//! Whether Linux lets Chromium lock its pages in. Chromium ends itself when it doesn't, without a word that the app could show.

/// Chromium's sandbox is made of the user namespaces of a program that isn't the administrator's. `read` gives a file's text.
pub fn sandbox(read: impl Fn(&str) -> Option<String>) -> bool {
    let is = |path, what| read(path).is_some_and(|s| s.trim() == what);
    // Ubuntu gives them only to programs that AppArmor has a profile for.
    let without_profile = is("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "1") && is("/proc/self/attr/current", "unconfined");
    // Its own filter refuses them, whatever the system allows.
    let flatpak = read("/.flatpak-info").is_some();
    !flatpak && !is("/proc/sys/user/max_user_namespaces", "0") && !is("/proc/sys/kernel/unprivileged_userns_clone", "0") && !without_profile
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_starts_only_where_pages_can_be_locked_in() {
        const MOST: &str = "/proc/sys/user/max_user_namespaces";
        const DEBIAN: &str = "/proc/sys/kernel/unprivileged_userns_clone";
        const UBUNTU: &str = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";
        const PROFILE: &str = "/proc/self/attr/current";
        for (what, files, want) in [
            ("a system that says nothing", &[][..], true),
            (
                "one that allows it",
                &[(MOST, "63000\n"), (DEBIAN, "1\n"), (UBUNTU, "0\n"), (PROFILE, "unconfined\n")],
                true,
            ),
            ("a Flatpak", &[(MOST, "63000\n"), ("/.flatpak-info", "[Application]\n")], false),
            ("none at all", &[(MOST, "0\n")], false),
            ("Debian's switch", &[(DEBIAN, "0\n")], false),
            ("Ubuntu, without a profile", &[(UBUNTU, "1\n"), (PROFILE, "unconfined\n")], false),
            (
                "Ubuntu, with one",
                &[(UBUNTU, "1\n"), (PROFILE, "ngtr-browser (unconfined)\n")],
                true,
            ),
        ] {
            let read = |path: &str| files.iter().find(|f| f.0 == path).map(|f| f.1.to_owned());
            assert_eq!(sandbox(read), want, "{what}");
        }
    }
}
