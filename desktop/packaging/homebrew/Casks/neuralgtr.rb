# The NeuralGTR Mac app from its GitHub release, for the NeuralGTR/homebrew-tap repository
# (docs/product/desktop.md#homebrew). scripts/homebrew.mjs sets version and sha256 at each release: the SHA-256 of
# each processor's notarized zip (`arch`, `sha256 arm:, intel:`).
cask "neuralgtr" do
  version "0.1.1"
  sha256 "2c75c73335a35435ed699349f3dc421521cbc045a2378b8a407d0f489bb9fe36"

  url "https://github.com/NeuralGTR/NeuralGTR/releases/download/v#{version}/NeuralGTR-darwin-universal-#{version}.zip",
      verified: "github.com/NeuralGTR/NeuralGTR/"
  name "NeuralGTR"
  desc "Private AI workspace for local models and any other model"
  homepage "https://neuralgtr.com/"

  livecheck do
    url :url
    strategy :github_latest
  end

  # The app updates itself (Squirrel.Mac, docs/product/desktop.md#updates), so `brew upgrade` leaves it alone unless
  # asked with --greedy, and Homebrew doesn't fight the app's own updates.
  auto_updates true
  depends_on macos: :ventura

  app "NeuralGTR.app"

  zap trash: [
    "~/Library/Application Support/NeuralGTR",
    "~/Library/Logs/NeuralGTR",
    "~/Library/Preferences/com.neuralgtr.desktop.plist",
    "~/Library/Saved Application State/com.neuralgtr.desktop.savedState",
  ]
end
