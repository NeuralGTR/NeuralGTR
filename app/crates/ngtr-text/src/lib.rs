//! Text as data an interface can draw (docs/product/desktop-core.md#the-text-models): a reply's Markdown as blocks, also
//! while it streams in, and changes to files as unified or side-by-side diffs.

pub mod diff;
pub mod highlight;
pub mod markdown;
mod mend;
pub mod mentions;
pub mod paths;
pub mod table;
mod visible;

pub use visible::{mixed_returns, visible, visible_line};
