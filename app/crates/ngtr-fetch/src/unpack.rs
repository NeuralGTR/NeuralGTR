//! Unpacks a part, or takes it over from the version that is there. Its list says which files may come out, how long they are and
//! what is in them, so an archive can't put anything anywhere else.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufReader, Read, Write};
use std::path::Path;

use aws_lc_rs::digest::{Context, SHA256};
use ruzstd::decoding::StreamingDecoder;

use crate::files::{self, Entry, LONGEST_LIST};
use crate::{Error, Part};

/// The first file in every archive.
const LIST: &str = "files.txt";

/// `into`: a new folder that is ours. `go_on` is asked for every piece.
pub fn unpack(archive: &Path, part: &Part, into: &Path, go_on: &dyn Fn() -> Result<(), Error>) -> Result<(), Error> {
    let packed = StreamingDecoder::new(BufReader::with_capacity(1 << 18, File::open(archive)?)).map_err(|_| Error::Changed)?;
    let mut tar = tar::Archive::new(packed);
    let mut entries = tar.entries().map_err(|_| Error::Changed)?;
    let first = entries.next().ok_or(Error::Changed)?.map_err(|_| Error::Changed)?;
    if &*first.path_bytes() != LIST.as_bytes() || !first.header().entry_type().is_file() {
        return Err(Error::Changed);
    }
    let mut text = Vec::new();
    first.take(LONGEST_LIST + 1).read_to_end(&mut text).map_err(|_| Error::Changed)?;
    let all = files::list(&text, &part.list)?;
    files::new_file(&files::list_file(into, part), false)?.write_all(&text)?;
    let mut waiting: HashMap<&[u8], &Entry> = all.iter().map(|e| (e.path.as_bytes(), e)).collect();
    for entry in entries {
        let mut from = entry.map_err(|_| Error::Changed)?;
        // Not a link, a folder or a device, not one that isn't on the list, and none twice.
        let wanted = waiting
            .remove(&*from.path_bytes())
            .filter(|e| from.header().entry_type().is_file() && from.size() == e.size);
        write(&mut from, wanted.ok_or(Error::Changed)?, into, go_on)?;
    }
    if waiting.is_empty() { Ok(()) } else { Err(Error::Changed) }
}

/// Takes the part over from another folder that has it.
pub fn copy(from: &Path, all: &[Entry], part: &Part, into: &Path, go_on: &dyn Fn() -> Result<(), Error>) -> Result<(), Error> {
    for entry in all {
        go_on()?;
        let to = into.join(&entry.path);
        files::make(to.parent().ok_or(Error::Pins)?)?;
        // On a Mac, and where Linux can, this takes no room on the disk.
        std::fs::copy(from.join(&entry.path), &to)?;
        files::rights(&to, entry.runs)?;
    }
    let list = files::list_file(into, part);
    std::fs::copy(files::list_file(from, part), &list)?;
    files::rights(&list, false)?;
    Ok(())
}

fn write(from: &mut impl Read, entry: &Entry, into: &Path, go_on: &dyn Fn() -> Result<(), Error>) -> Result<(), Error> {
    let file = into.join(&entry.path);
    files::make(file.parent().ok_or(Error::Pins)?)?;
    let mut to = files::new_file(&file, entry.runs)?;
    let (mut sum, mut piece) = (Context::new(&SHA256), vec![0; 1 << 18]);
    loop {
        go_on()?;
        // What can't be read is a broken archive, what can't be written is the disk's.
        let n = match from.read(&mut piece) {
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            other => other.map_err(|_| Error::Changed)?,
        };
        if n == 0 {
            break;
        }
        sum.update(&piece[..n]);
        to.write_all(&piece[..n])?;
    }
    if files::hex(sum) == entry.sha256 {
        Ok(())
    } else {
        Err(Error::Changed)
    }
}
