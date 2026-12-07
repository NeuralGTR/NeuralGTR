# The NeuralGTR Mac app from its GitHub release, for the NeuralGTR/homebrew-tap repository
# (docs/product/desktop.md#homebrew). Each release sets version and sha256: the SHA-256 of the
# notarized universal zip.
cask "neuralgtr" do
  version "0.1.0"
  sha256 "de33fa3f9ed732307fc6feb7944e6beabff5946a3fd30b0842f6e8af29e7da4d"

  url "https://github.com/NeuralGTR/NeuralGTR/releases/download/v#{version}/NeuralGTR-darwin-universal-#{version}.zip",
      verified: "github.com/NeuralGTR/NeuralGTR/"
  name "NeuralGTR"
  desc "Private AI workspace for local models and any other model"
  homepage "https://neuralgtr.com/"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :monterey

  app "NeuralGTR.app"

  zap trash: [
    "~/Library/Application Support/NeuralGTR",
    "~/Library/Logs/NeuralGTR",
    "~/Library/Preferences/com.neuralgtr.desktop.plist",
    "~/Library/Saved Application State/com.neuralgtr.desktop.savedState",
  ]
end
