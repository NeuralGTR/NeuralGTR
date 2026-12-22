//! What is new since the interface last drew, so it touches only that.

use std::sync::Arc;

use ngtr_protocol::Item;

/// Where `next` first differs from `prev`. The view keeps unchanged items as the same `Arc`, so nothing is compared deeply.
pub fn first_change(prev: &[Arc<Item>], next: &[Arc<Item>]) -> usize {
    prev.iter().zip(next).take_while(|(a, b)| Arc::ptr_eq(a, b)).count()
}

/// How a text that streams in went on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextChange<'a> {
    Same,
    /// These words came after what was there.
    Added(&'a str),
    /// It isn't a continuation: the reply started over.
    Replaced,
}

pub fn text_change<'a>(prev: &str, next: &'a str) -> TextChange<'a> {
    match next.strip_prefix(prev) {
        Some("") => TextChange::Same,
        Some(added) => TextChange::Added(added),
        None => TextChange::Replaced,
    }
}
