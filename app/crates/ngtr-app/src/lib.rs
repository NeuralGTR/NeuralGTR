//! The window of the native desktop app (docs/product/desktop-core.md#the-window): NeuralGTR Code, on Everglass. [`Desk`] is all of it
//! that can be seen and pressed, and knows the host only through [`Out`] and [`Msg`], so tests use it without either a
//! host or a screen; `link` is the real connection.

mod attach;
mod automations;
mod bars;
mod chats;
mod chats_account;
pub mod chats_sample;
mod chats_settings;
mod chats_settings_view;
mod chats_view;
mod describe;
mod desk;
mod foot;
mod knowledge_settings;
pub mod link;
mod local_models;
mod local_models_view;
mod markdown;
mod mention;
mod meter;
mod models_settings;
mod models_settings_view;
mod overview;
mod panes;
mod preview;
mod rows;
pub mod sample;
mod sidebar;
mod skills;
mod slash;
mod style;
mod tabs;
mod talk;
mod terminal;
mod view;
pub mod words;
mod worktree;

pub use attach::Handed;
pub use automations::{Auto, Change, First, Sent};
pub use chats::{Act as ChatAct, Asked as ChatAsked};
pub use chats_account::SignIn;
pub use chats_settings::{Field, Section, Setting, Typed};
pub use desk::Panel;
pub use desk::{Connect, Desk, Msg, Out, Tag};
pub use knowledge_settings::Shelf;
pub use local_models::Here;
pub use mention::Half;
pub use models_settings::{Models, Part, Slot};
pub use overview::{About, Fact};
pub use panes::{Pane, PaneAsk};
pub use sidebar::{Do, Sure};
pub use skills::{Blank, SkillAsk, Skilled, Whose};
pub use slash::Move;
pub use terminal::{Act, Does};
pub use worktree::Branch;
