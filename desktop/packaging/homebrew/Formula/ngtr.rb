# ngtr from npm (@neuralgtr/ngtr), for the NeuralGTR/homebrew-tap repository (docs/product/desktop.md#homebrew).
# Each release sets version and sha256: the SHA-256 of npm's tarball for that version.
class Ngtr < Formula
  desc "NeuralGTR Code in your terminal: a coding agent for any model"
  homepage "https://neuralgtr.com/"
  url "https://registry.npmjs.org/@neuralgtr/ngtr/-/ngtr-0.2.0.tgz"
  sha256 "d09342eb32490566596a719a20ef082e5d350a94895dff1797f7f5b7f620c8e6"
  license "AGPL-3.0-only"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    assert_match "ngtr v#{version}", shell_output("#{bin}/ngtr --version")
  end
end
