// A PDF of one page, for the tests: red, with a word on it, a link over all of it, and a script that runs when it opens.
export function makePdf({ script, link }) {
  const drawn = "1 0 0 rg 0 0 600 600 re f BT /F1 24 Tf 0 g 50 500 Td (needle) Tj ET";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R/OpenAction 5 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 600]/Contents 4 0 R/Annots[6 0 R]/Resources<</Font<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>",
    `<</Length ${drawn.length}>>\nstream\n${drawn}\nendstream`,
    `<</S/JavaScript/JS(${script.replace(/[()\\]/g, "\\$&")})>>`,
    `<</Type/Annot/Subtype/Link/Rect[0 0 600 600]/Border[0 0 0]/A<</S/URI/URI(${link})>>>>`,
  ];
  let out = "%PDF-1.7\n";
  const at = objects.map((o, i) => {
    const here = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(here).padStart(10, "0")} 00000 n \n`;
  });
  return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`;
}
