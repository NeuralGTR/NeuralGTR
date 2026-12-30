# The native Mac app from its GitHub release, for the NeuralGTR/homebrew-tap repository
# (docs/product/desktop.md#homebrew). desktop/scripts/homebrew.mjs takes this one for a release that
# has the native app, and writes the version and both sums.
cask "neuralgtr" do
  arch arm: "aarch64", intel: "x86_64"

  version "0.0.0"
  sha256 arm:   "0000000000000000000000000000000000000000000000000000000000000000",
         intel: "0000000000000000000000000000000000000000000000000000000000000000"

  url "https://github.com/NeuralGTR/NeuralGTR/releases/download/v#{version}/NeuralGTR-#{version}-macos-#{arch}.zip"
  name "NeuralGTR"
  desc "Private AI workspace for local models and any other model"
  homepage "https://neuralgtr.com/"

  livecheck do
    url :url
    strategy :github_latest
  end

  # The app updates itself, so `brew upgrade` leaves it alone unless asked with --greedy.
  auto_updates true
  depends_on macos: :ventura

  app "NeuralGTR.app"

  # Not the earlier app's data, which is the user's only copy until they brought it over.
  zap trash: [
    "~/Library/Application Support/NeuralGTR Desktop",
    "~/Library/Application Support/NeuralGTR Native",
    "~/Library/Preferences/com.neuralgtr.native.plist",
    "~/Library/Saved Application State/com.neuralgtr.native.savedState",
  ]

  caveats <<~EOS
    This is the new NeuralGTR. Chats of the earlier app aren't deleted, and it brings them over when you ask it to:
      https://neuralgtr.com/docs/moving
  EOS
end
