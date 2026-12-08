# ngtr from npm (@neuralgtr/ngtr), for the NeuralGTR/homebrew-tap repository (docs/product/desktop.md#homebrew).
# Each release sets version and sha256: the SHA-256 of npm's tarball for that version.
class Ngtr < Formula
  desc "NeuralGTR Code in your terminal: a coding agent for any model"
  homepage "https://neuralgtr.com/"
  url "https://registry.npmjs.org/@neuralgtr/ngtr/-/ngtr-0.1.1.tgz"
  sha256 "a1b5cd4e40f7f2a0dab5424d1e4c6c24642201f3dcd622a8c877893c273a9842"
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
