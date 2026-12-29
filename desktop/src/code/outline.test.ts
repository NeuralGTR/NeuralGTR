import { describe, expect, it } from "vitest";

import { outlineOf } from "./outline";

/** Each language's declarations as `outline` reports them: the lines kept, by number. */
describe("outline", () => {
  it.each([
    [
      "a.ts",
      "import x from 'y';\nexport async function load(id: string) {\n  if (x) {\n  }\n}\nexport class Store {\n  private items = [];\n  async get(id: string): Promise<Item> {\n    for (const i of this.items) {\n  }\n}\ninterface Item {}\nexport const handler = async (req: Request) => {\nconst local = 1;\ntype Id = string;",
      [2, 6, 8, 12, 13, 15],
    ],
    ["a.py", "import os\n\nclass A:\n    def go(self):\n        pass\n\nasync def main():\n    x = 1", [3, 4, 7]],
    ["a.go", "package main\n\ntype S struct {\n}\n\nfunc (s *S) Run() error {\n\treturn nil\n}", [3, 6]],
    ["a.rs", "use std::io;\npub struct A;\nimpl A {\n    pub fn new() -> Self { A }\n}\nfn main() {}", [2, 3, 4, 6]],
    ["A.java", "package x;\npublic class A {\n    private int n;\n    public void run(String s) {\n        if (n > 0) {\n    }\n}", [2, 4]],
    ["a.rb", "class A\n  def go\n  end\nend", [1, 2]],
    ["a.c", "#include <stdio.h>\nstruct point { int x; };\nint main(int argc, char **argv) {\n  return 0;\n}", [2, 3]],
    ["README.md", "# Title\ntext\n```sh\n# not a heading\n```\n## Part", [1, 6]],
  ])("%s", (file, text, lines) => {
    expect(outlineOf(text, file)!.map((l) => Number(l.split(":")[0]))).toEqual(lines);
  });

  it("knows nothing of other files", () => expect(outlineOf("x", "a.bin")).toBeNull());
});
