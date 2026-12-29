//! What a client asks (`web/src/lib/workspace/commands.ts`). Each is answered once it is done, or, for one that starts a
//! reply, once the reply has started. A refusal is the words to show. Without a `chat`, a command about the open chat
//! is for whichever is open when it arrives.

use std::fmt;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Access, ConnectorPlace, CustomSave, Effect, Extra, HookRow, Invite, McpRow, Question, Reading, TwoStep, is_false};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum ChatCommand {
    /// Shows a chat.
    #[serde(rename = "open")]
    Open { id: String },
    /// Shows an empty chat, in a project or not.
    #[serde(rename = "new")]
    New {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        project: Option<String>,
    },
    /// Makes the empty chat shown a private one, or an ordinary one again.
    #[serde(rename = "private")]
    Private { on: bool },
    /// Saves the private chat shown.
    #[serde(rename = "keep")]
    Keep,
    /// Answers [`Sent`]; the reply comes as events. `attachments` as `app:read-files` gave them.
    #[serde(rename = "send")]
    Send {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        text: String,
        #[serde(default)]
        attachments: Vec<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        place: Option<Place>,
    },
    /// The name of the town at a position, as a `String`: it leaves the computer rounded to about a kilometre.
    #[serde(rename = "place.name")]
    PlaceName { latitude: f64, longitude: f64 },
    /// Stops the reply being written.
    #[serde(rename = "stop")]
    Stop {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
    },
    /// Sends a waiting message now.
    #[serde(rename = "queue.now")]
    QueueNow { id: String },
    #[serde(rename = "queue.remove")]
    QueueRemove { id: String },
    /// Writes the last reply again, with another model if one is named.
    #[serde(rename = "regenerate")]
    Regenerate {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
    },
    /// Goes on with a reply that was cut off.
    #[serde(rename = "continue")]
    Continue {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
    },
    /// Sends one of the user's messages again with other words, as a new version.
    #[serde(rename = "edit")]
    Edit {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        id: String,
        text: String,
    },
    /// Shows another version of a message.
    #[serde(rename = "version")]
    Version {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        id: String,
        to: usize,
    },
    #[serde(rename = "rename")]
    Rename { id: String, title: String },
    #[serde(rename = "pin")]
    Pin { id: String, on: bool },
    /// Into a project, or out of all of them.
    #[serde(rename = "move")]
    Move {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        project: Option<String>,
    },
    /// A shared chat ends for everyone if the user owns it; otherwise they leave it. Asked about first.
    #[serde(rename = "delete")]
    Delete { id: String },
    /// Asked about first.
    #[serde(rename = "delete.all")]
    DeleteAll,
    /// Answers `Vec<`[`ChatHit`]`>`.
    #[serde(rename = "search")]
    Search { query: String },
    /// A chat as Markdown: answers [`Export`].
    #[serde(rename = "export")]
    Export { id: String },
    /// Every chat in one file: answers [`Export`].
    #[serde(rename = "backup")]
    Backup,
    /// Adds a backup's chats: answers [`Added`].
    #[serde(rename = "backup.add")]
    BackupAdd { text: String },
    /// The transcript as it is shown: answers `Vec<`[`Entry`]`>`.
    #[serde(rename = "entries")]
    Entries,
    /// Answers `Option<String>`.
    #[serde(rename = "attachment.text")]
    AttachmentText { id: String },
    /// What a message has no room for, a long document's text or a video: the app's host's, when it reads files.
    #[serde(rename = "attachment.keep")]
    AttachmentKeep { id: String, text: String },
    /// A picture or video the model made: answers `Option<`[`MadeFile`]`>`, none when it isn't kept here.
    #[serde(rename = "media")]
    Media { id: String },
    /// Writes it where the user chose.
    #[serde(rename = "media.save")]
    MediaSave { id: String, path: String },
    /// The whole of a cut tool result, a page at a time.
    #[serde(rename = "output")]
    Output {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        offset: Option<usize>,
    },
    #[serde(rename = "notice.seen")]
    NoticeSeen,
    /// From a shared chat.
    #[serde(rename = "message.remove")]
    MessageRemove {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        id: String,
    },
    /// The skills a chat can use.
    #[serde(rename = "skills")]
    Skills,
    /// One skill with its instructions.
    #[serde(rename = "skill")]
    Skill { name: String },
    /// One written by the model from what the user asks for, or the one in `current` changed: answers [`SkillText`].
    /// `at` is `chat` or `code`. Nothing is saved.
    #[serde(rename = "skill.draft")]
    SkillDraft {
        model: String,
        request: String,
        #[serde(rename = "where")]
        at: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        current: Option<SkillText>,
    },
    /// Only the settings that change, by their own names; null puts an optional one back to unset.
    #[serde(rename = "settings")]
    Settings { change: Extra },
    /// Every setting as it was at first, but the model.
    #[serde(rename = "settings.reset")]
    SettingsReset,
    /// What isn't given stays; `look: Some(None)` takes the named theme off.
    #[serde(rename = "look")]
    Look {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        theme: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none", with = "given")]
        look: Option<Option<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        language: Option<String>,
    },
    /// `custom` keeps a name the user typed in the list.
    #[serde(rename = "model")]
    Model {
        id: String,
        #[serde(default, skip_serializing_if = "crate::is_false")]
        custom: bool,
    },
    #[serde(rename = "preset")]
    Preset { id: String },
    /// A model under a name of its own, by [`crate::Preset`]'s names; a new one has no id yet.
    #[serde(rename = "preset.save")]
    PresetSave { preset: Extra },
    #[serde(rename = "preset.remove")]
    PresetRemove { id: String },
    /// Gives an action these keys (`mod+shift+k`), or none: answers [`KeysGiven`].
    #[serde(rename = "shortcut.set")]
    ShortcutSet {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keys: Option<String>,
        /// Also when they are another action's, which has none then.
        #[serde(default, skip_serializing_if = "is_false")]
        take: bool,
    },
    /// Back to the default keys, of one or of all: answers [`KeysGiven`].
    #[serde(rename = "shortcut.reset")]
    ShortcutReset {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
    },
    #[serde(rename = "models.refresh")]
    ModelsRefresh,
    /// Answers [`ProviderList`].
    #[serde(rename = "providers")]
    Providers,
    #[serde(rename = "provider.save")]
    ProviderSave(ProviderDraft),
    /// Answers [`ProviderTest`].
    #[serde(rename = "provider.test")]
    ProviderTest(ProviderDraft),
    #[serde(rename = "provider.remove")]
    ProviderRemove {
        id: String,
        #[serde(rename = "where")]
        place: Kept,
    },
    /// Writes the providers and the models' options to the file picked in the window; `keys`: with this computer's keys.
    /// The host writes it, so no key comes here.
    #[serde(rename = "models.setup.export")]
    ModelsSetupExport { keys: bool, path: String },
    /// Adds what such a file has: answers what to say.
    #[serde(rename = "models.setup.import")]
    ModelsSetupImport { path: String },
    /// Raw request fields as typed: answers what is wrong with them, if anything is.
    #[serde(rename = "models.extra.check")]
    ModelsExtraCheck { text: String },
    /// What the chats search the web with: answers [`Engines`].
    #[serde(rename = "search.engine")]
    SearchEngine,
    /// No kind is NeuralGTR's own search. No key keeps the one saved.
    #[serde(rename = "search.engine.set")]
    SearchEngineSet {
        kind: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        url: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        key: Option<Key>,
        account: bool,
    },
    /// Opens a document beside the chat, or a new version of it.
    #[serde(rename = "canvas")]
    Canvas {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        doc: CanvasDoc,
    },
    /// What the user typed in it.
    #[serde(rename = "canvas.write")]
    CanvasWrite {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        content: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
    },
    #[serde(rename = "canvas.show")]
    CanvasShow {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        on: bool,
    },
    #[serde(rename = "canvas.undo")]
    CanvasUndo {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
    },
    #[serde(rename = "canvas.remove")]
    CanvasRemove {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
    },
    /// The model changes it as asked, or only the part given (in UTF-16 units). `quick` is one of the edits it offers.
    #[serde(rename = "canvas.edit")]
    CanvasEdit {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chat: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        instruction: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        quick: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        range: Option<Range>,
    },
    #[serde(rename = "memory.add")]
    MemoryAdd {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        category: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        project: Option<String>,
    },
    /// What isn't given stays; `project: Some(None)` is every chat.
    #[serde(rename = "memory.change")]
    MemoryChange {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        category: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pinned: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none", with = "given")]
        project: Option<Option<String>>,
    },
    #[serde(rename = "memory.delete")]
    MemoryDelete { id: String },
    /// Asked about first.
    #[serde(rename = "memory.clear")]
    MemoryClear,
    /// A new one without an id: answers [`Made`].
    #[serde(rename = "project.save")]
    ProjectSave(ProjectDraft),
    /// As `app:read-files` gave them.
    #[serde(rename = "project.files.add")]
    ProjectFilesAdd { id: String, files: Vec<Value> },
    #[serde(rename = "project.files.remove")]
    ProjectFilesRemove { id: String, file: String },
    /// Its chats stay. Asked about first.
    #[serde(rename = "project.delete")]
    ProjectDelete { id: String },
    /// A Code folder on a computer: its sessions follow the project.
    #[serde(rename = "project.code.link", rename_all = "camelCase")]
    ProjectCodeLink {
        id: String,
        computer: String,
        computer_name: String,
        project: String,
        name: String,
    },
    #[serde(rename = "project.code.unlink")]
    ProjectCodeUnlink { id: String, computer: String },
    #[serde(rename = "project.share")]
    ProjectShare { id: String },
    #[serde(rename = "project.unshare")]
    ProjectUnshare { id: String },
    #[serde(rename = "project.people")]
    ProjectPeople { id: String },
    #[serde(rename = "project.invite")]
    ProjectInvite { id: String, email: String },
    #[serde(rename = "project.uninvite")]
    ProjectUninvite { id: String, user: String },
    /// Answers [`Made`].
    #[serde(rename = "knowledge.create")]
    KnowledgeCreate { name: String },
    #[serde(rename = "knowledge.rename")]
    KnowledgeRename { id: String, name: String },
    #[serde(rename = "knowledge.remove")]
    KnowledgeRemove { id: String },
    /// Whether the account keeps it too.
    #[serde(rename = "knowledge.sync")]
    KnowledgeSync { id: String, on: bool },
    /// Reads a page into it.
    #[serde(rename = "knowledge.link")]
    KnowledgeLink { id: String, url: String },
    /// Read already, with what went wrong with others; the app's host sends this for `app:add-documents`. What went wrong
    /// is in `Knowledge::error`.
    #[serde(rename = "knowledge.files.add")]
    KnowledgeFilesAdd {
        id: String,
        files: Vec<Value>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        errors: Vec<String>,
    },
    /// So many more documents are being read, or fewer: the app's host's too.
    #[serde(rename = "knowledge.reading")]
    KnowledgeReading { id: String, by: i64 },
    /// A file someone else can add: answers `Option<`[`Export`]`>`.
    #[serde(rename = "knowledge.export")]
    KnowledgeExport { id: String },
    /// What went wrong is in `Knowledge::error`.
    #[serde(rename = "knowledge.import")]
    KnowledgeImport { name: String, text: String },
    #[serde(rename = "knowledge.source.remove")]
    KnowledgeSourceRemove { id: String, source: String },
    /// The bases a chat searches.
    #[serde(rename = "knowledge.use")]
    KnowledgeUse { id: String, bases: Vec<String> },
    #[serde(rename = "account.feature")]
    AccountFeature { feature: String, on: bool },
    /// What isn't in the account yet is sent first. The chats start again without the account's.
    #[serde(rename = "account.signOut")]
    AccountSignOut,
    /// Where the account is signed in: answers `Vec<`[`Device`]`>`.
    #[serde(rename = "account.devices")]
    AccountDevices,
    #[serde(rename = "account.refresh")]
    AccountRefresh,
    /// The account's sections in Settings: answers an [`AccountPage`](crate::AccountPage).
    #[serde(rename = "account.page")]
    AccountPage,
    /// Answers `Vec<`[`AccountEvent`](crate::AccountEvent)`>`.
    #[serde(rename = "account.activity")]
    AccountActivity,
    /// This and the changes below answer an [`AccountChanged`](crate::AccountChanged), refusals too. The service checks the
    /// password; an account without one sends an empty one.
    #[serde(rename = "account.name")]
    AccountName { name: String },
    #[serde(rename = "account.email")]
    AccountEmail { email: String, password: Key },
    /// Sends a new link to confirm the address.
    #[serde(rename = "account.confirmEmail")]
    AccountConfirmEmail,
    #[serde(rename = "account.password")]
    AccountPassword { password: Key, next: Key, again: Key },
    #[serde(rename = "account.removePasskey")]
    AccountRemovePasskey { id: String, name: String, password: Key },
    #[serde(rename = "account.2fa")]
    AccountTwoStep {
        #[serde(flatten)]
        step: TwoStep,
    },
    #[serde(rename = "account.signOutDevice")]
    AccountSignOutDevice { id: String },
    #[serde(rename = "account.signOutOthers")]
    AccountSignOutOthers,
    /// This device too: the chats start again without the account.
    #[serde(rename = "account.signOutEverywhere")]
    AccountSignOutEverywhere,
    /// The account's own data as a file: answers an `Export`.
    #[serde(rename = "account.export")]
    AccountExport,
    /// For good. `email` is typed out by the user. Answers a refusal, or nothing once it is gone.
    #[serde(rename = "account.delete")]
    AccountDelete { email: String, password: Key },
    #[serde(rename = "sync.now")]
    SyncNow,
    /// Shares a chat with other accounts.
    #[serde(rename = "share")]
    Share {
        id: String,
        /// With everyone in the chat's project, which is shared itself.
        #[serde(default, skip_serializing_if = "crate::is_false")]
        project: bool,
    },
    #[serde(rename = "share.stop")]
    ShareStop { id: String },
    /// Leaves a chat somebody else shared; the copy here goes.
    #[serde(rename = "share.leave")]
    ShareLeave { id: String },
    /// To the admins of the service the chat is shared on, about it or one `message` of it. The reasons are `REPORT_REASONS` in `web/src/lib/sharing/types.ts`.
    #[serde(rename = "share.report")]
    ShareReport {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        reason: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        details: String,
    },
    /// Turns the chat's read-only link on or off.
    #[serde(rename = "share.link")]
    ShareLink { id: String, on: bool },
    #[serde(rename = "share.people")]
    SharePeople { id: String },
    #[serde(rename = "share.invite")]
    ShareInvite { id: String, email: String },
    #[serde(rename = "share.uninvite")]
    ShareUninvite { id: String, user: String },
    /// `ScheduleInput` in `web/src/lib/schedules/schedules.ts`; without a `chatId` it gets a new chat, without a `tz` the user's.
    #[serde(rename = "schedule.add")]
    ScheduleAdd { schedule: Value },
    #[serde(rename = "schedule.pause")]
    SchedulePause { id: String, on: bool },
    #[serde(rename = "schedule.run")]
    ScheduleRun { id: String },
    #[serde(rename = "schedule.delete")]
    ScheduleDelete { id: String },
    #[serde(rename = "schedules.refresh")]
    SchedulesRefresh,

    /// Hugging Face's models for what is typed: a list of [`HubModel`](crate::HubModel).
    #[serde(rename = "local.search")]
    LocalSearch { query: String, engine: String, job: String },
    /// Answers [`HubFiles`](crate::HubFiles).
    #[serde(rename = "local.files")]
    LocalFiles { repo: String, engine: String },
    /// Downloads a model and starts it, at the size that suits this computer unless a file is named. Answered once it
    /// runs; how the download goes is in `local_download`.
    #[serde(rename = "local.get")]
    LocalGet {
        repo: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        file: Option<String>,
        engine: String,
    },
    /// Downloads the file a link names: [`Got`](crate::Got).
    #[serde(rename = "local.link")]
    LocalLink { url: String },
    #[serde(rename = "local.cancel")]
    LocalCancel,
    /// The failed download was seen.
    #[serde(rename = "local.dismiss")]
    LocalDismiss,
    /// Adds a model another app downloaded, and starts it.
    #[serde(rename = "local.use")]
    LocalUse { id: String },
    #[serde(rename = "local.start")]
    LocalStart { id: String },
    #[serde(rename = "local.stop")]
    LocalStop { id: String },
    #[serde(rename = "local.remove")]
    LocalRemove { id: String },
    /// Measures how fast it is here.
    #[serde(rename = "local.speed")]
    LocalSpeed { id: String },
    /// Whether it writes ahead.
    #[serde(rename = "local.fast")]
    LocalFast { id: String, on: bool },
    /// Whether it reads images.
    #[serde(rename = "local.images")]
    LocalImages { id: String, on: bool },
    #[serde(rename = "local.images.get")]
    LocalImagesGet { id: String },
    /// Only what changes, under its name in [`LocalSettings`](crate::LocalSettings) or `cacheGb`.
    #[serde(rename = "local.settings")]
    LocalSettings { change: Extra },
    /// Asks for a file with the app's own dialog, and adds it.
    #[serde(rename = "local.file")]
    LocalFile,
    #[serde(rename = "local.folder")]
    LocalFolder {
        #[serde(rename = "do")]
        what: FolderDo,
    },
    #[serde(rename = "local.cache.clear")]
    LocalCacheClear,
    /// Installs (or updates) Apple's engine, or removes it.
    #[serde(rename = "local.mlx")]
    LocalMlx { on: bool },
    /// Using none goes back to the bundled engine.
    #[serde(rename = "local.engine")]
    LocalEngine {
        #[serde(rename = "do")]
        what: EngineDo,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    /// **On this computer** at the first start, in one click: answered at once, then `welcome` says how it goes, and is gone
    /// once a model runs.
    #[serde(rename = "welcome.local")]
    WelcomeLocal,
    #[serde(rename = "welcome.close")]
    WelcomeClose,
    /// The tip that is due for the controls on screen: a [`Tip`](crate::Tip), or null.
    #[serde(rename = "tip.next")]
    TipNext { available: Vec<String>, typing: bool },
    #[serde(rename = "tip.seen")]
    TipSeen { id: String },
    /// The ways to [`Donate`](crate::Donate).
    #[serde(rename = "donate")]
    Donate,
    #[serde(rename = "tip.skip")]
    TipSkip,
    /// **Set it up**: answered at once, then `local_setup` says how it goes.
    #[serde(rename = "local.setup")]
    LocalSetup {
        #[serde(rename = "do")]
        what: SetupDo,
    },
    /// Asks for a file somebody shared with the app's own dialog: a [`CustomDraft`](crate::CustomDraft), or null.
    #[serde(rename = "local.custom.open")]
    LocalCustomOpen,
    /// The same for an adapter: an [`Adapter`](crate::Adapter), or null.
    #[serde(rename = "local.custom.adapter")]
    LocalCustomAdapter,
    #[serde(rename = "local.custom.save")]
    LocalCustomSave { model: Box<CustomSave> },
    /// Writes a file to share, where the app's own dialog says.
    #[serde(rename = "local.custom.share")]
    LocalCustomShare { id: String },
    /// How it goes is in `local_import`.
    #[serde(rename = "local.import")]
    LocalImport {
        #[serde(rename = "do")]
        what: ImportDo,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        repo: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        quant: Option<String>,
    },
    /// Asks a decision model: a [`Decision`](crate::Decision) for each question.
    #[serde(rename = "local.decide")]
    LocalDecide {
        id: String,
        state: String,
        questions: Vec<Question>,
    },
    /// **Try it** for a model that speaks: a WAV file, as `$bytes`.
    #[serde(rename = "local.speak")]
    LocalSpeak {
        id: String,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        voice: Option<String>,
    },
    /// The names of its voices, once it runs.
    #[serde(rename = "local.voices")]
    LocalVoices { id: String },
    /// And for one that listens: a WAV, MP3 or FLAC file in Base64, as text.
    #[serde(rename = "local.transcribe")]
    LocalTranscribe { id: String, audio: String },
    /// Only what changes: `on`, `port`, `origins`.
    #[serde(rename = "local.api")]
    LocalApi { change: Extra },
    #[serde(rename = "local.api.newKey")]
    LocalApiNewKey,
    /// Answers [`ApiKeys`](crate::ApiKeys). Only when the user asks to see or copy it.
    #[serde(rename = "local.api.key")]
    LocalApiKey,

    /// Reads the user's connectors into `connectors`. Until then nothing can be connected.
    #[serde(rename = "connectors.load")]
    ConnectorsLoad,
    /// How it goes is in `connectors`.
    #[serde(rename = "connectors.connect")]
    ConnectorsConnect(Connect),
    #[serde(rename = "connectors.remove")]
    ConnectorsRemove { name: String },
    /// Takes away what failed.
    #[serde(rename = "connectors.dismiss")]
    ConnectorsDismiss,
    #[serde(rename = "connectors.place")]
    ConnectorsPlace { name: String, place: ConnectorPlace },
    /// Answers once the browser's sign-in is done, or it is signed `out`.
    #[serde(rename = "connectors.signIn")]
    ConnectorsSignIn { name: String, out: bool },
    /// Whether MCP servers may show pages of their own.
    #[serde(rename = "connectors.apps")]
    ConnectorsApps { on: bool },
    /// Every skill outside a project: answers [`SkillsAll`].
    #[serde(rename = "skills.all")]
    SkillsAll,
    /// One as it is written: answers [`SkillText`].
    #[serde(rename = "skills.text")]
    SkillsText { name: String, from: SkillFrom },
    /// In chats and in Code.
    #[serde(rename = "skills.on")]
    SkillsOn { name: String, on: bool },
    /// Changes Code's settings: only what is in `change`.
    #[serde(rename = "code.set")]
    CodeSet { change: Extra },
    #[serde(rename = "code.reset")]
    CodeReset,
    /// Adds a permission rule after the others, or refuses it with the words to show.
    #[serde(rename = "code.rule")]
    CodeRule { effect: Effect, target: String },
    #[serde(rename = "code.rule.remove")]
    CodeRuleRemove { rule: String },
    /// Answers [`CodeHooks`](crate::CodeHooks), as saving them does.
    #[serde(rename = "code.hooks")]
    CodeHooks,
    /// Every hook as it should be.
    #[serde(rename = "code.hooks.save")]
    CodeHooksSave { rows: Vec<HookRow> },
    /// Answers [`CodeServers`](crate::CodeServers), as saving them does.
    #[serde(rename = "code.mcp")]
    CodeMcp,
    #[serde(rename = "code.mcp.save")]
    CodeMcpSave { rows: Vec<McpRow> },
    /// Answers a list of [`Plugin`](crate::Plugin). With `ask`, the host first asks the user about each one that isn't on yet.
    #[serde(rename = "code.plugins")]
    CodePlugins { ask: bool },
    /// Answers [`BrowserLink`](crate::BrowserLink), or nothing while it can't be told. `pair` starts or ends a pairing first.
    #[serde(rename = "code.browser")]
    CodeBrowser {
        #[serde(skip_serializing_if = "Option::is_none")]
        pair: Option<bool>,
    },
    /// Answers [`Phones`](crate::Phones).
    #[serde(rename = "code.phones")]
    CodePhones,
    /// What the Voice settings offer. Answers [`VoiceChoices`](crate::VoiceChoices).
    #[serde(rename = "voice.choices")]
    VoiceChoices,
    /// Downloads this one of the recommended models for `job` ("listen" or "speak") and uses it for that. Answered once it is
    /// here; how the download goes is in `local_download`.
    #[serde(rename = "voice.get")]
    VoiceGet { job: String, repo: String },
    /// Whether what is said can become words here; the error says what is missing.
    #[serde(rename = "voice.ready")]
    VoiceReady,
    /// A 16 kHz WAV file in Base64: answers what was said as a `String`.
    #[serde(rename = "voice.transcribe")]
    VoiceTranscribe { audio: String },
    /// A reply in the pieces it is read aloud in: a `Vec<String>`.
    #[serde(rename = "voice.sentences")]
    VoiceSentences { text: String },
    /// One of them as a WAV file, as bytes. `language`: what it is in, when that is known (ISO 639-1).
    #[serde(rename = "voice.speak")]
    VoiceSpeak {
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        language: Option<String>,
    },
    /// Voice mode in the open chat; the host tells the window when to listen and what to play.
    #[serde(rename = "voice.start")]
    VoiceStart,
    /// Ends it, with the reply being written.
    #[serde(rename = "voice.end")]
    VoiceEnd,
    /// Stops the reply, and listens again.
    #[serde(rename = "voice.interrupt")]
    VoiceInterrupt,
    /// The microphone is on, or why it isn't.
    #[serde(rename = "voice.mic")]
    VoiceMic {
        #[serde(skip_serializing_if = "Option::is_none")]
        refused: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// What it hears: 16 bits, 16000 times a second, in Base64.
    #[serde(rename = "voice.sound")]
    VoiceSound { audio: String },
    /// A piece of the reply is over, or couldn't be played.
    #[serde(rename = "voice.played")]
    VoicePlayed {
        n: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// A Code session's read-only link. This and every change to it answer an [`SessionLink`](crate::SessionLink), or
    /// nothing without one.
    #[serde(rename = "session-link")]
    SessionLink { id: String },
    /// Makes it, or sends the session as it is now. `diffs`: the changed lines go too.
    #[serde(rename = "session-link.share")]
    SessionLinkShare { id: String, diffs: bool },
    /// Ends the address it had. `link` is the link's own id.
    #[serde(rename = "session-link.new")]
    SessionLinkNew { link: String },
    #[serde(rename = "session-link.delete")]
    SessionLinkDelete { link: String },
    /// Connections shared with other accounts. This and every change to them answer [`ModelShares`](crate::ModelShares).
    #[serde(rename = "model-shares")]
    ModelShares,
    /// `models` as typed; empty means all the connection lists.
    #[serde(rename = "model-shares.create", rename_all = "camelCase")]
    ShareModels {
        connection: String,
        name: String,
        models: String,
        per_day: u32,
        max_members: u32,
    },
    #[serde(rename = "model-shares.change", rename_all = "camelCase")]
    ChangeShare {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        per_day: Option<u32>,
        /// "new" makes a link, and ends the one before; "off" ends it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        link: Option<String>,
    },
    #[serde(rename = "model-shares.delete")]
    DeleteShare { id: String },
    #[serde(rename = "model-shares.remove")]
    RemoveFromShare { id: String, user: String },
    #[serde(rename = "model-shares.leave")]
    LeaveShare { id: String },
    /// Your computers are shown: each is asked for its models. Answers the account's that are on, as
    /// [`OtherComputer`](crate::OtherComputer)s. How connecting and asking goes is in the state.
    #[serde(rename = "computers")]
    Computers,
    #[serde(rename = "computers.check")]
    CheckComputer { id: String },
    /// By its link, or one of the account's.
    #[serde(rename = "computers.join")]
    JoinComputer {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        link: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account: Option<String>,
    },
    #[serde(rename = "computers.remove")]
    ForgetComputer { id: String },
    /// Opens **Continue in Code** for a chat. What is in it is the state's `handoff`.
    #[serde(rename = "handoff.open")]
    HandOff { id: String },
    #[serde(rename = "handoff.include")]
    HandoffInclude { on: bool },
    #[serde(rename = "handoff.project")]
    HandoffProject { id: String },
    /// Asks for a folder with the system's picker.
    #[serde(rename = "handoff.folder")]
    HandoffFolder,
    #[serde(rename = "handoff.cancel")]
    HandoffCancel,
    /// Answers a [`HandedOff`](crate::HandedOff), or nothing while it can't start.
    #[serde(rename = "handoff.start")]
    HandoffStart { goal: String },
    /// Opens the panel with a side question about a Code session, or a `quote` of it, and asks at once with a `question`. What is
    /// in it is the state's `side`.
    #[serde(rename = "side.open")]
    AskBeside {
        session: String,
        model: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        quote: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        question: Option<String>,
    },
    #[serde(rename = "side.ask")]
    SideAsk { question: String },
    #[serde(rename = "side.stop")]
    SideStop,
    /// Another question about the same.
    #[serde(rename = "side.again")]
    SideAgain,
    #[serde(rename = "side.close")]
    SideClose,
    /// What to say while a reply in Code hasn't started. Answers a list of [`WaitStep`](crate::WaitStep). Asked again when
    /// one of these changes.
    #[serde(rename = "wait.steps")]
    WaitSteps {
        /// The model's label; none for our own servers.
        #[serde(skip_serializing_if = "Option::is_none")]
        provider: Option<String>,
        /// The model answered a moment ago, as far as the session knows.
        #[serde(default, skip_serializing_if = "is_false")]
        warm: bool,
        /// The message has files.
        #[serde(default, skip_serializing_if = "is_false")]
        files: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        reading: Option<Reading>,
    },
    /// What is allowed without asking. Answers a list of [`Remembered`](crate::Remembered).
    #[serde(rename = "approvals")]
    Approvals,
    /// Be asked about this again. Answers what is left.
    #[serde(rename = "approvals.forget")]
    ApprovalsForget { kind: String, value: Value },
    /// Answers the organization's [`Policy`](crate::Policy), or nothing without one.
    #[serde(rename = "policy")]
    Policy,
    /// Answers [`Anywhere`](crate::Anywhere).
    #[serde(rename = "anywhere")]
    Anywhere,
    /// Answers [`PairLink`](crate::PairLink) for one device: for Code when it says an `access`, else for the models. The
    /// notice `phone:paired` says when it was used.
    #[serde(rename = "pair")]
    Pair {
        relay: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        access: Option<Access>,
        #[serde(skip_serializing_if = "Option::is_none")]
        guest: Option<Invite>,
    },
}

/// Whose a skill is outside a project: the user's own, or built in for chats or for Code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SkillFrom {
    Own,
    Chat,
    Code,
}

/// A skill as the message field's `/` menu shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SkillOffer {
    pub name: String,
    pub description: String,
    /// What to write after its name, or "".
    pub hint: String,
    pub kind: String,
    /// "built-in" or "user".
    pub source: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SkillLine {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SkillsAll {
    pub own: Vec<SkillLine>,
    pub chat: Vec<SkillLine>,
    pub code: Vec<SkillLine>,
    /// The names of those turned off.
    pub off: Vec<String>,
}

/// What is being connected.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Connect {
    /// One of the directory, with its token where it needs one.
    Listed {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        token: Option<Key>,
    },
    /// A server at an address of the user's own. `headers` as typed, one per line.
    Own {
        name: String,
        url: Key,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        headers: Option<Key>,
    },
}

/// A key or token on its way to the host, which keeps it: never printed.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct Key(pub String);

impl fmt::Debug for Key {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(if self.0.is_empty() { "Key(none)" } else { "Key(…)" })
    }
}

/// Where a connection or a key is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kept {
    Account,
    /// The system's keychain.
    Device,
}

/// A message needs to know where the user is and no place is set: what they answered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Place {
    Location(String),
    /// "once", or "never" to not be asked again.
    Skip(String),
}

/// What came of giving an action its keys: nothing here, and it has them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct KeysGiven {
    /// Why they can't be used: "needs-modifier" or "reserved".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refused: Option<String>,
    /// The action whose they are; nothing has changed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub other: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub shown: Vec<String>,
}

/// Who a project or a chat is shared with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct People {
    pub members: Vec<Member>,
    /// The address of a chat's read-only link, for its owner, while it is on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Member {
    pub id: String,
    pub name: String,
    /// Only its owner sees it; empty for everyone else.
    #[serde(default)]
    pub email: String,
    /// "owner" or "member".
    pub role: String,
    pub picture: crate::Blend,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A device the account is signed in on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    /// A sign-in to the admin console.
    pub admin: bool,
    /// The one asking.
    pub current: bool,
    /// When it was last used, in words.
    pub used: String,
}

/// A skill as it is written: `name` is what is typed after the `/`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SkillText {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub body: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Range {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CanvasDoc {
    pub content: String,
    /// Its first heading or line, when not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// "markdown", or a programming language.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

/// A provider's form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDraft {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub kind: String,
    pub label: String,
    pub base_url: String,
    /// Empty keeps the one saved.
    pub key: Key,
    /// Separated by commas; empty lists what the provider says it has.
    pub models: String,
    /// One `Name: value` a line. Secret too: some carry a key.
    pub headers: Key,
    #[serde(rename = "where")]
    pub place: Kept,
    /// Where the one being changed is kept now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub was: Option<Kept>,
}

/// What isn't given stays as it is.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ProjectDraft {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `Some(None)` is the plain folder.
    #[serde(default, skip_serializing_if = "Option::is_none", with = "given")]
    pub icon: Option<Option<String>>,
    /// `Some(None)` is no color.
    #[serde(default, skip_serializing_if = "Option::is_none", with = "given")]
    pub color: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,
    /// The knowledge bases its chats search.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub knowledge: Option<Vec<String>>,
}

// ── Answers ─────────────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sent {
    pub sent: bool,
    /// "place": ask the user where they are, then send again with a [`Place`].
    pub ask: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatHit {
    pub id: String,
    pub title: String,
    /// The text around the first match; none when only the title matched.
    pub snippet: Option<Snippet>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snippet {
    pub before: String,
    #[serde(rename = "match")]
    pub found: String,
    pub after: String,
}

/// A file to save: its name and text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Export {
    pub name: String,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Added {
    pub found: usize,
    pub added: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Made {
    pub id: String,
}

/// A line of the transcript.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Entry {
    #[serde(rename_all = "camelCase")]
    Message { message: String, same_turn: bool },
    /// Tool results in a row, as one line that says in words what they did.
    #[serde(rename_all = "camelCase")]
    Tools {
        id: String,
        tools: Vec<String>,
        summary: String,
        state: Value,
        same_turn: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProviderList {
    /// What can be connected.
    pub kinds: Vec<ProviderKind>,
    pub connections: Vec<Connection>,
    /// Why the account's connections are missing from the list.
    pub error: Option<String>,
}

/// A provider that can be connected.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderKind {
    pub kind: String,
    pub label: String,
    /// The usual address.
    pub base_url: String,
    /// Where its keys are made.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keys_url: Option<String>,
    pub editable_url: bool,
    pub key_optional: bool,
    pub tile: Tile,
}

/// The tiles of the makers we know, by the maker.
pub type Tiles = IndexMap<String, Tile>;

/// A provider's logo on its colour. No colours is a quiet tile, no mark a plain server.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tile {
    pub brand: Option<Brand>,
    pub mark: Vec<Mark>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Brand {
    /// `#rrggbb`, behind the mark and of it.
    pub bg: String,
    pub fg: String,
}

/// A filled shape in a square of 24, with its opacity.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    pub d: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub o: Option<f64>,
}

/// A saved connection. Its key stays with the host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub base_url: String,
    pub models: Vec<String>,
    #[serde(rename = "where")]
    pub place: Kept,
    /// How its key ends.
    pub key_hint: String,
    pub header_names: Vec<String>,
    /// Why the organization's policy keeps it from being used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused: Option<String>,
    /// No keychain can seal its key, so it is forgotten when the app quits.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub until_quit: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderTest {
    pub ok: bool,
    #[serde(default)]
    pub models: Vec<String>,
    pub error: Option<String>,
}

/// The search engines to choose from beside our own search, and the one in use (none is ours).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Engines {
    pub kinds: IndexMap<String, EngineKind>,
    pub engine: Option<Engine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineKind {
    pub label: String,
    /// Where its keys are made.
    pub keys_url: String,
    pub price: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Engine {
    pub kind: String,
    /// How its key ends, or a SearXNG's address.
    pub hint: String,
    #[serde(rename = "where")]
    pub place: Kept,
    /// As for a [`Connection`].
    #[serde(default, rename = "untilQuit", skip_serializing_if = "std::ops::Not::not")]
    pub until_quit: bool,
}

/// `Some(None)` is a null that was given, apart from a field that is missing.
pub(crate) mod given {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<S: Serializer>(v: &Option<Option<String>>, s: S) -> Result<S::Ok, S::Error> {
        v.as_ref().and_then(Option::as_ref).serialize(s)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
        Option::deserialize(d).map(Some)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderDo {
    Choose,
    Default,
    Show,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EngineDo {
    Install,
    Use,
    Remove,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SetupDo {
    Start,
    NotNow,
    Close,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportDo {
    /// Reads a repository, named in `repo`.
    Check,
    /// Asks for a folder with the app's own dialog.
    Folder,
    Quant,
    Start,
    Cancel,
}
