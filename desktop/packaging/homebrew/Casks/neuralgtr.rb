# The NeuralGTR Mac app from its GitHub release, for the NeuralGTR/homebrew-tap repository
# (docs/product/desktop.md#homebrew). scripts/homebrew.mjs sets version and sha256 at each release: the SHA-256 of
# each processor's notarized zip (`arch`, `sha256 arm:, intel:`).
cask "neuralgtr" do
  arch arm: "arm64", intel: "x64"

  version "0.2.0"
  sha256 arm:   "a2a94970b324a469c27f80d0e0c597d2dbff5c998c2e8d901afd821c9da4890f",
         intel: "0c5509e34f9a6c2e3b3e933791a01c1d37a34c11bd4e73a7141b6715deb3cd25"

  url "https://github.com/NeuralGTR/NeuralGTR/releases/download/v#{version}/NeuralGTR-darwin-#{arch}-#{version}.zip",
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
