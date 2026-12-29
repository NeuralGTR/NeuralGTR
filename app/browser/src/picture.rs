//! A page's picture. Chromium draws an open menu of a page (a `<select>`) apart, so it is laid over the page here.

#[derive(Clone, Default)]
pub struct Layer {
    pub width: usize,
    pub height: usize,
    /// Four bytes for each pixel.
    pub rows: Vec<u8>,
}

#[derive(Default)]
pub struct Picture {
    page: Layer,
    /// Its place in pixels, and what it shows once it is drawn.
    menu: Option<((i32, i32), Layer)>,
}

impl Picture {
    pub fn page(&mut self, page: Layer) {
        self.page = page;
    }
    pub fn menu(&mut self, menu: Layer) {
        if let Some((_, was)) = &mut self.menu {
            *was = menu;
        }
    }
    pub fn menu_at(&mut self, x: i32, y: i32) {
        self.menu.get_or_insert_default().0 = (x, y);
    }
    pub fn menu_gone(&mut self) {
        self.menu = None;
    }

    /// Both together. Nothing before the page was drawn.
    pub fn whole(&self) -> Option<Layer> {
        if self.page.rows.is_empty() {
            return None;
        }
        let mut out = self.page.clone();
        let Some(((x, y), menu)) = &self.menu else { return Some(out) };
        for row in 0..menu.height {
            let Some(down) = usize::try_from(*y as i64 + row as i64).ok().filter(|d| *d < out.height) else {
                continue;
            };
            let skip = usize::try_from(-*x).unwrap_or(0);
            let left = usize::try_from(*x).unwrap_or(0);
            let wide = menu.width.saturating_sub(skip).min(out.width.saturating_sub(left));
            let (to, from) = ((down * out.width + left) * 4, (row * menu.width + skip) * 4);
            if wide > 0 {
                out.rows[to..to + wide * 4].copy_from_slice(&menu.rows[from..from + wide * 4]);
            }
        }
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer(width: usize, height: usize, with: u8) -> Layer {
        Layer {
            width,
            height,
            rows: vec![with; width * height * 4],
        }
    }
    fn shown(p: &Picture) -> Vec<String> {
        let all = p.whole().unwrap();
        all.rows
            .chunks(all.width * 4)
            .map(|r| r.chunks(4).map(|p| p[0].to_string()).collect())
            .collect()
    }

    #[test]
    fn an_open_menu_lies_over_the_page_until_it_closes() {
        let mut p = Picture::default();
        assert!(p.whole().is_none());
        p.page(layer(4, 3, 0));
        p.menu_at(1, 1);
        assert_eq!(shown(&p), ["0000"; 3]);
        p.menu(layer(2, 1, 7));
        assert_eq!(shown(&p), ["0000", "0770", "0000"]);
        p.menu_gone();
        assert_eq!(shown(&p), ["0000"; 3]);
    }

    #[test]
    fn a_menu_that_is_partly_outside_is_cut_off() {
        for (at, want) in [
            ((-1, -1), ["7000", "0000", "0000"]),
            ((3, 2), ["0000", "0000", "0007"]),
            ((9, 9), ["0000"; 3]),
            ((-9, 0), ["0000"; 3]),
        ] {
            let mut p = Picture::default();
            p.page(layer(4, 3, 0));
            p.menu_at(at.0, at.1);
            p.menu(layer(2, 2, 7));
            assert_eq!(shown(&p), want, "{at:?}");
        }
    }
}
