// Plain text, Markdown and source code.
export async function open(kit, item, box, o) {
  const b = new Uint8Array(await o.bytes());
  let text, odd = false;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b); } catch { text = new TextDecoder("windows-1252").decode(b); odd = true; }
  const wide = text.includes("\r\n");
  const area = kit.h("textarea.text", { spellcheck: "false", "aria-label": item.name, readonly: !o.change, oninput: () => o.changed(), onkeydown(e) { if (e.key === "Tab" && !e.shiftKey && o.change) { e.preventDefault(); document.execCommand("insertText", false, "  "); } } });
  area.value = text;
  kit.fill(box, area);
  if (odd && o.change) kit.tell(kit.t("text.old"), { sign: "info" });
  if (o.change) kit.fill(o.tools, kit.button(kit.t("save"), () => o.save(), { main: true }));
  area.focus(); area.setSelectionRange(0, 0);
  return { auto: true, save: async () => new Blob([wide ? area.value.replace(/\r?\n/g, "\r\n") : area.value]) };
}
