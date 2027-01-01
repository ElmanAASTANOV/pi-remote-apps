// ---- sharing, links, and earlier versions ----
const shareDialog = tries(async item => {
  const [now, people] = await Promise.all([api(`items/${item.id}/sharing`), api("people")]);
  let changed = false;
  // who is chosen, and whether they may change it. Nobody gets anything before the button
  const picked = new Map();
  await dialog(t("share.title", { name: item.name }), () => {
    const box = h("div.sharing");
    const say = tries(async json => { const s = await post(`items/${item.id}/sharing`, json); changed = true; paint(s); });
    const paint = s => {
      const rest = people.filter(p => !s.people.some(x => x.id === p.id) && !picked.has(p.id)), chosen = people.filter(p => picked.has(p.id));
      const who = chosen.length === 1 ? fullName(chosen[0]) : t("share.people", { n: chosen.length });
      const right = (change, set) => h("button.key", { type: "button", onclick: e => menu([false, true].map(c => ({ label: t(c ? "share.change" : "share.look"), on: change === c, run: () => set(c) })), e.currentTarget) }, h("span", null, t(change ? "share.change" : "share.look")), icon("down", 16));
      const give = tries(async e => {
        const b = e.currentTarget; b.disabled = true;
        try { for (const p of chosen) { s = await post(`items/${item.id}/sharing`, { do: "give", person: p.id, change: picked.get(p.id) }); picked.delete(p.id); changed = true; } tell(t("share.done", { name: who }), { items: [item] }); } finally { paint(s); }
      });
      const address = s.link && `${location.origin}/s/${s.link.token}`;
      const link = more => say({ do: "link", days: s.link?.until ? Math.max(1, Math.round((s.link.until - Date.now()) / 864e5)) : 0, ...more });
      fill(box,
        people.length ? h("ul", null,
          s.people.map(p => h("li.row", null, face(p, 40), h("span.grow", null, h("b.one", null, fullName(p)), h("small.dim", null, p.username)), h("button.key", { type: "button", onclick: e => menu([{ label: t("share.look"), on: !p.change, run: () => say({ do: "give", person: p.id, change: false }) }, { label: t("share.change"), on: p.change, run: () => say({ do: "give", person: p.id, change: true }) }, "-", { label: t("share.end"), bad: true, run: () => say({ do: "take", person: p.id }) }], e.currentTarget) }, h("span", null, t(p.change ? "share.change" : "share.look")), icon("down", 16)))),
          rest.length > 0 && h("li", null, h("button.add-person", { type: "button", onclick: e => menu(rest.map(p => ({ label: fullName(p), sign: "people", run() { picked.set(p.id, false); paint(s); } })), e.currentTarget) }, h("span.sign", null, icon("plus")), h("b", null, t("share.add"))))) : h("p.dim", null, t("share.nobody")),
        chosen.length > 0 && h("div.panel.draft", null,
          chosen.map(p => h("div.row", null, face(p, 40), h("span.grow", null, h("b.one", null, fullName(p)), h("small.dim", null, t("share.notYet"))), right(picked.get(p.id), c => { picked.set(p.id, c); paint(s); }), round("x", t("share.out", { name: fullName(p) }), () => { picked.delete(p.id); paint(s); }))),
          button(t("share.with", { name: who }), give, { sign: "share", main: true })),
        h("div.panel", null,
          h("div.row", null, h("span.grow", null, h("b", null, t("link.title")), h("small.dim", null, t("link.text"))), toggle(!!s.link, t("link.title"), on => say(on ? { do: "link", days: 7 } : { do: "unlink" }))),
          s.link && [
            h("div.row.address", null, h("span.grow.one", null, address.replace(/^https?:\/\//, "")), button(t("copy.it"), e => copyText(address, e.currentTarget), { sign: "copy", main: true })),
            h("div.row", null, h("span.grow", null, t("link.ends")), h("button.key", { type: "button", onclick: e => menu([1, 7, 30, 0].map(d => ({ label: d ? t("days", { n: d }) : t("link.never"), run: () => link({ days: d }) })), e.currentTarget) }, h("span", null, s.link.until ? dated({ day: "numeric", month: "long" }, s.link.until) : t("link.never")), icon("down", 16))),
            h("div.row", null, h("span.grow", null, t("link.password")), toggle(s.link.locked, t("link.password"), async on => { if (!on) return link({ password: "" }); const w = await askText(t("link.password"), t("password"), "", t("save")); if (!w) return false; await link({ password: w }); })),
          ]));
    };
    paint(now);
    return box;
  }, { wide: true });
  if (changed) page.refresh?.();
});
const versionsDialog = tries(async (item, change = true) => {
  const all = await api(`items/${item.id}/versions`);
  const line = (v, now) => h("li.row", null, h("span.sign", null, icon(now ? "check" : "versions", 19)), h("span.grow", null, h("b.one", null, now ? t("version.now") : when(v.changed)), h("small.dim.one", null, [now ? when(item.changed) : v.username && t("version.before", { name: v.name || v.username }), bytes(v.size)].filter(Boolean).join(", "))),
    !now && round("download", t("download"), () => { const a = h("a", { href: `/api/items/${item.id}/versions/${v.id}?save=1`, download: "" }); document.body.append(a); a.click(); a.remove(); }), !now && change && button(t("version.back"), tries(async () => { await post(`items/${item.id}/versions/${v.id}`); $("dialog[open]")?.close(); page.refresh?.(); tell(t("version.done"), { sign: "versions" }); })));
  await dialog(t("versions"), () => [h("ul.versions", null, line(item, true), all.map(v => line(v))), h("p.dim", null, t(all.length ? "versions.text" : "versions.none"))], { wide: true });
});
