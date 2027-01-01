// Word files. The editor is docx-editor, and everything happens in this browser.
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', O = "http://schemas.openxmlformats.org/";
export async function open(kit, item, box, o) {
  const [word, bytes] = await Promise.all([kit.load("word.js"), o.bytes()]);
  kit.style("word.css");
  const pane = kit.h("div.word");
  kit.fill(box, pane);
  let ready = false;
  // opening it is no change yet: that takes somebody who types or clicks
  const stop = new AbortController();
  for (const e of ["keydown", "pointerdown", "beforeinput", "paste", "drop"]) document.addEventListener(e, () => (ready = true), { capture: true, signal: stop.signal });
  const made = await word.open(bytes, pane, { language: kit.lang, author: kit.me?.name || kit.me?.username || "", dark: kit.night.matches, readOnly: !o.change, onChange: () => ready && o.changed(), onError: e => { console.error(e); kit.tell(kit.t("open.broken"), { bad: true }); } });
  // on a phone the page is smaller than the room that the editor keeps for it
  const scroll = kit.$(".docx-editor__scroll-container", pane);
  if (scroll) scroll.scrollLeft = (scroll.scrollWidth - scroll.clientWidth) / 2;
  if (o.change) kit.fill(o.tools, kit.button(kit.t("save"), () => o.save(), { main: true }));
  return { auto: true, keys: true, save: () => made.save(), close: () => { stop.abort(); made.close(); } };
}
/// An empty file, on A4.
export const blank = kit => kit.zip({
  "[Content_Types].xml": `${X}<Types xmlns="${O}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
  "_rels/.rels": `${X}<Relationships xmlns="${O}package/2006/relationships"><Relationship Id="rId1" Type="${O}officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/_rels/document.xml.rels": `${X}<Relationships xmlns="${O}package/2006/relationships"><Relationship Id="rId1" Type="${O}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  "word/styles.xml": `${X}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${[[1, 36], [2, 28], [3, 24]].map(([n, size]) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`).join("")}</w:styles>`,
  "word/document.xml": `${X}<w:document ${W}><w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
});
