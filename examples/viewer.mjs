import {createView, REGION_LABELS} from "../anatomy_svg/sdk/index.mjs";

const get = id => document.getElementById(id);
const catalogCache = new Map();
const {presets, views: embedded} = JSON.parse(get("view-data").textContent);
const surfacePresets = presets.filter(preset => !preset.cutaway);
const colors = {
  navy: {silhouette_fill: "#132d42", highlight_fill: "#ff6054", inactive_fill: "#29495c"},
  warm: {silhouette_fill: "#e2e6e3", highlight_fill: "#eb7857", inactive_fill: "#ccd4cf"},
};
const groupNames = {
  chest: "Pectoralis major", biceps: "Biceps brachii", triceps: "Triceps brachii",
  rectus_abdominis: "Rectus abdominis", rectus_abdominis_upper: "Upper rectus abdominis",
  rectus_abdominis_lower: "Lower rectus abdominis", rotator_cuff: "Rotator cuff",
  deltoids: "Deltoids", trapezius: "Trapezius", gastrocnemius: "Gastrocnemius",
};
const previewHighlights = {chest: 1, deltoids: .8, biceps: .8, abs: .85, rectus_femoris: .8};
const tierIntensity = {primary: 1, secondary: .65, stabilizer: .35};
const viewNames = new Map(presets.map(({id, label}) => [id, label]));
const initial = {
  anatomy_grouping: {abs: "separated", "abs.upper": "separated", "abs.lower": "separated"},
  highlights: {...previewHighlights},
  internal_muscles: {mode: "ghost", ghost_opacity: .28},
  camera: {framing: "full_body", zoom: 1, auto_frame: false},
  styling: {width: 700, height: 980, inactive_detail: "major", gap_px: 4, rounding: 1,
    path_precision: 3, ...colors.navy},
};

let current;
let mounted;
let settings = initial;
let lastRequest = 0;
let frame = 0;
let pending;
let gesture;
let suppressClick = 0;

function announce(message, error = false) {
  get("status").textContent = message;
  get("status").toggleAttribute("data-error", error);
}

function announceReady() {
  const shown = mounted?.svg.getAttribute("data-anatomy-regions");
  const limb = /^(arm|leg|foot)_(left|right)/.exec(shown ?? "")?.[0];
  const label = limb && (shown === limb || /^leg_(left|right) foot_\1$/.test(shown)) ?
    REGION_LABELS[limb] + " shown. " : "";
  announce(current?.data.about.cutaway ? "Click a muscle to highlight it." :
    label + "Drag to rotate. Click a muscle to highlight it.");
}

function captionFor(data) {
  const read = data.about.sex === "female" ? "Illustrative female atlas" : "Male source atlas";
  const step = data.precision.metres_per_sample * 1000;
  return read + (data.about.cutaway ? " · Isolated cutaway · " : " · ") +
    step.toFixed(2) + " mm projection samples";
}

function friendly(key) {
  const words = key.replaceAll("_", " ");
  return groupNames[key] ?? words[0].toUpperCase() + words.slice(1);
}

function catalogFor(data) {
  const leaves = new Map(data.taxonomy.leaves.map(row => [row.id, row]));
  const parents = new Map(Object.entries(data.taxonomy.groups).flatMap(([parent, children]) =>
    children.map(child => [child, parent])));
  const entries = new Map();
  for (const [id, targets] of Object.entries(data.taxonomy.selectors)) {
    const sided = /_(left|right)$/.exec(id);
    const key = sided ? id.slice(0, -sided[0].length) : id;
    const members = targets.map(target => leaves.get(target));
    const leaf = members[0];
    const cutaway = members.every(member => member?.cutaway === leaf?.cutaway) ? leaf?.cutaway : undefined;
    entries.set(id, {
      id, name: groupNames[key] ?? leaf?.label ?? friendly(key), cutaway,
      side: sided ? friendly(sided[1]) : leaf?.side === "midline" ? "Midline" : "Both",
    });
  }
  // The catalog's alias keys remain valid in JSON. Search lists each distinct selection once.
  const unique = new Set();
  const search = [...entries.values()].sort((a, b) =>
    Number(a.id.includes(".")) - Number(b.id.includes(".")) ||
    Number(!groupNames[a.id]) - Number(!groupNames[b.id]) ||
    a.id.localeCompare(b.id)).filter(entry => {
    const targets = data.taxonomy.selectors[entry.id].join(" ");
    if (unique.has(targets)) return false;
    unique.add(targets);
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name) || a.side.localeCompare(b.side));
  const groups = search.filter(({id}) => !/_(left|right)$/.test(id) &&
    data.taxonomy.selectors[id].every(target => Object.hasOwn(data.taxonomy.groups, target)))
    .map(entry => [entry.id, entry]);
  return {entries, search, groups, parents};
}

async function preset(key) {
  const packed = embedded[key];
  if (!packed) throw new Error("This angle is unavailable in the preset bundle.");
  if (!catalogCache.has(key)) {
    const read = async () => {
      if (typeof DecompressionStream !== "function") {
        throw new Error("Use a current browser to open the embedded anatomy views.");
      }
      const bytes = Uint8Array.from(atob(packed), value => value.charCodeAt(0));
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      const data = await new Response(stream).json();
      return {data, sdk: createView(data)};
    };
    const promise = read().catch(error => {
      if (catalogCache.get(key) === promise) catalogCache.delete(key);
      throw error;
    });
    catalogCache.set(key, promise);
    if (catalogCache.size > 8) catalogCache.delete(catalogCache.keys().next().value);
  }
  const result = catalogCache.get(key);
  catalogCache.delete(key);
  catalogCache.set(key, result);
  return result;
}

function render(next, refresh = false) {
  if (!mounted) return false;
  try {
    mounted.update(next);
    settings = next;
    syncControls();
    if (refresh) drawRows();
    announceReady();
    return true;
  } catch (error) {
    drawRows();
    syncControls();
    announce(error.message, true);
    return false;
  }
}

function schedule(root, key, value) {
  const base = pending ?? settings;
  const previous = typeof base[root] === "object" ? base[root] :
    (root === "internal_muscles" ? {mode: base[root] ?? "ghost"} : {});
  pending = {...base, [root]: {...previous, [key]: value}};
  if (!frame) frame = requestAnimationFrame(flush);
}

function flush() {
  cancelAnimationFrame(frame);
  frame = 0;
  if (!pending) return;
  const next = pending;
  pending = undefined;
  render(next);
}

function putOption(select, value, text) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = text;
  select.append(option);
}

function setView(data, key, sdk = createView(data)) {
  const allowed = new Set(sdk.ids);
  const next = {
    ...settings,
    anatomy_grouping: Object.fromEntries(Object.entries(settings.anatomy_grouping ?? {})
      .filter(([id]) => allowed.has(id))),
    highlights: Object.fromEntries(Object.entries(settings.highlights ?? {})
      .filter(([id]) => allowed.has(id))),
  };
  const output = sdk.mount(get("preview"), next);
  mounted?.destroy();
  mounted = output;
  settings = next;
  current = {data, key, ...catalogFor(data)};
  get("preview").toggleAttribute("data-cutaway", Boolean(data.about.cutaway));
  get("preview").setAttribute("aria-label", data.about.cutaway ? "Cutaway preview. Click a muscle to highlight it." :
    "Anatomical preview. Drag or use the left and right arrow keys to rotate.");
  const angle = get("angle");
  angle.querySelector('option[value="custom"]')?.remove();
  if (key === "custom") putOption(angle, "custom", "Imported view");
  get("body").value = data.about.sex;
  angle.value = key === "custom" ? key : key.slice(data.about.sex.length + 1);
  get("view-title").textContent = friendly(data.about.sex) + " · " +
    (key === "custom" ? data.about.yaw + "° yaw, " + data.about.pitch + "° pitch" : viewNames.get(angle.value));
  get("view-caption").textContent = captionFor(data);
  const group = get("group");
  const prior = group.value;
  group.replaceChildren();
  for (const [id, entry] of current.groups) putOption(group, id, entry.name);
  group.value = current.groups.some(([id]) => id === prior) ? prior : "chest";
  get("export").disabled = get("save-config").disabled = false;
  drawRows();
  syncControls();
  announceReady();
}

async function loadPreset({quiet = false} = {}) {
  flush();
  let angle = get("angle").value;
  if (angle === "custom") angle = "front";
  const key = get("body").value + "-" + angle;
  const ticket = ++lastRequest;
  if (!quiet) announce("Loading view…");
  try {
    const {data, sdk} = await preset(key);
    if (ticket === lastRequest) setView(data, key, sdk);
  } catch (error) {
    if (ticket === lastRequest) announce(error.message, true);
  }
}

function entryOf(id) {
  return current.entries.get(id) ?? {id, name: id, side: ""};
}

function highlightValue(raw) {
  const item = raw && typeof raw === "object" ? raw : {intensity: raw};
  const number = tierIntensity[item.intensity] ?? item.intensity ?? 1;
  const color = item.color ?? settings.styling?.palette?.[item.intensity] ??
    settings.styling?.highlight_fill ?? colors.navy.highlight_fill;
  return {number, color: color.length === 4 ? "#" + [...color.slice(1)].map(ch => ch + ch).join("") : color,
    explicit: item.color};
}

function element(tag, attributes, text) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawRows() {
  const list = get("highlights");
  const selections = Object.entries(settings.highlights ?? {});
  get("highlight-count").textContent = selections.length + (selections.length === 1 ? " selection" : " selections");
  if (!selections.length) {
    list.replaceChildren(element("p", {class: "empty"}, "Add muscles from the list or click them on the figure."));
    return;
  }
  list.replaceChildren(...selections.map(([id, value]) => {
    const entry = entryOf(id);
    const {number, color} = highlightValue(value);
    const title = element("p", {class: "muscle-title"}, entry.name);
    title.append(element("span", {class: "muscle-side"}, entry.side));
    const swatch = element("input", {type: "color", "aria-label": entry.name + " " + entry.side + " color", value: color});
    const remove = element("button", {class: "remove", type: "button",
      "aria-label": "Remove " + entry.name + " " + entry.side}, "×");
    const top = element("div", {class: "row-top"});
    top.append(swatch, title, remove);
    const range = element("input", {type: "range", min: 0, max: 1, step: .01, value: number,
      "aria-label": entry.name + " " + entry.side + " intensity"});
    const percent = element("output", {}, Math.round(number * 100) + "%");
    const controls = element("div", {class: "row-range"});
    controls.append(range, percent);
    function update(setColor) {
      const base = pending ?? settings;
      const prior = highlightValue(base.highlights[id]);
      const intensity = Number(range.value);
      const tint = setColor ? swatch.value : prior.explicit;
      percent.value = Math.round(intensity * 100) + "%";
      schedule("highlights", id, tint ? {intensity, color: tint} : intensity);
    }
    range.addEventListener("input", () => update(false));
    swatch.addEventListener("input", () => update(true));
    remove.addEventListener("click", () => changeSelection(id, false));
    const row = element("div", {class: "muscle-row", "data-highlight": id});
    row.append(top, controls);
    if (viewNames.has(entry.cutaway) && current.data.about.cutaway !== entry.cutaway) {
      const open = element("button", {type: "button", class: "show-cutaway",
        "data-cutaway-target": entry.cutaway}, "View cutaway");
      open.addEventListener("click", () => {
        get("angle").value = entry.cutaway;
        loadPreset();
      });
      row.append(open);
    }
    return row;
  }));
}

function focusRow(id) {
  const row = [...get("highlights").children].find(item => item.dataset.highlight === id);
  row?.querySelector('input[type="range"]')?.focus();
}

function changeSelection(id, add) {
  flush();
  if (!current) return;
  const {selectors} = current.data.taxonomy;
  if (!Object.hasOwn(selectors, id)) return;
  const next = {...settings, highlights: {...settings.highlights},
    anatomy_grouping: {...settings.anatomy_grouping}};
  if (add && !Object.hasOwn(next.highlights, id)) {
    next.highlights[id] = 1;
    for (const selected of selectors[id]) {
      for (let p = current.parents.get(selected); p; p = current.parents.get(p)) {
        next.anatomy_grouping[p] = "separated";
      }
    }
  } else if (!add) {
    delete next.highlights[id];
  } else {
    return;
  }
  render(next, true);
}

function groupMode(target) {
  const {taxonomy} = current.data;
  let value = "default";
  let scope = Infinity;
  for (const [alias, mode] of Object.entries(settings.anatomy_grouping ?? {})) {
    const ids = taxonomy.selectors[alias];
    if (ids?.includes(target) && ids.length <= scope) {
      value = mode;
      scope = ids.length;
    }
  }
  return value;
}

function showGrouping() {
  if (!current) return;
  const list = current.data.taxonomy.selectors[get("group").value];
  if (!list) return;
  const modes = new Set(list.map(groupMode));
  const select = get("grouping");
  select.querySelector('option[value="mixed"]')?.remove();
  if (modes.size > 1) putOption(select, "mixed", "Mixed by side");
  select.value = modes.size === 1 ? modes.values().next().value : "mixed";
}

function syncControls() {
  const camera = settings.camera ?? {};
  const styling = settings.styling ?? {};
  get("framing").disabled = Boolean(current?.data.about.cutaway);
  get("framing").value = current?.data.about.cutaway ? "cutaway" : camera.framing ?? "full_body";
  get("auto-frame").checked = camera.auto_frame ?? false;
  get("region-focus").hidden = !current?.data.regional;
  get("isolate").value = camera.isolate || "off";
  get("isolation-options").hidden = !camera.isolate && !camera.hide_regions?.length;
  get("hide-head").checked = camera.hide_regions?.includes("head") ?? false;
  get("hide-arms").checked = camera.hide_regions?.includes("arms") ?? false;
  get("show-pairs").checked = camera.single_symmetric_limb === false;
  get("zoom").value = camera.zoom ?? 1;
  const internal = typeof settings.internal_muscles === "object" ?
    settings.internal_muscles : {mode: settings.internal_muscles};
  get("depth").value = internal.mode ?? "ghost";
  get("ghost-opacity").value = internal.ghost_opacity ?? .28;
  get("ghost-value").value = Math.round(Number(get("ghost-opacity").value) * 100) + "%";
  get("ghost-control").hidden = get("depth").value !== "ghost";
  get("highlighted-opacity").value = internal.highlighted_opacity ?? get("ghost-opacity").value;
  get("highlighted-value").value = Math.round(Number(get("highlighted-opacity").value) * 100) + "%";
  get("highlighted-control").hidden = get("depth").value !== "ghost";
  get("depth-legend").hidden = get("depth").value !== "ghost" ||
    !mounted?.svg.querySelector('[data-anatomy-layer="ghost"]:not([opacity="0"])');
  get("detail").value = styling.inactive_fill === "hidden" ? "hidden" : styling.inactive_detail ?? "major";
  const palettes = Object.entries(colors).find(([, value]) => value.silhouette_fill ===
    (styling.silhouette_fill ?? colors.navy.silhouette_fill));
  const palette = get("palette");
  if (!palettes && !palette.querySelector('option[value="custom"]')) putOption(palette, "custom", "Custom colors");
  palette.value = palettes?.[0] ?? "custom";
  get("rounding").value = styling.rounding ?? 1;
  get("gap").value = styling.gap_px ?? 3.5;
  get("canvas-width").value = styling.width ?? 900;
  get("canvas-height").value = styling.height ?? 1200;
  get("precision").value = styling.path_precision ?? 3;
  get("expose-pectoral").checked = styling.expose_pectoral_origin ?? false;
  get("zoom-value").value = get("zoom").value + "×";
  get("rounding-value").value = Math.round(Number(get("rounding").value) * 100) + "%";
  get("gap-value").value = get("gap").value + " px";
  showGrouping();
  if (document.activeElement !== get("config")) get("config").value = JSON.stringify(settings, null, 2);
}

function showResults() {
  if (!current) return;
  const query = get("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const candidates = current.search.filter(({name, id, side, cutaway}) => {
    const text = (name + " " + id + " " + side + " " + (viewNames.get(cutaway) ?? "")).toLowerCase();
    return query.every(token => text.includes(token));
  });
  const rows = candidates.slice(0, 60).map(entry => {
    const selected = Object.hasOwn(settings.highlights ?? {}, entry.id);
    const item = element("button", {class: "result", type: "button", "aria-pressed": selected,
      "data-result": entry.id});
    item.append(document.createTextNode(entry.name), element("span", {class: "muscle-side"}, entry.side));
    item.addEventListener("click", () => {
      const list = get("results");
      const scroll = list.scrollTop;
      changeSelection(entry.id, !selected);
      showResults();
      list.scrollTop = scroll;
      [...list.children].find(child => child.dataset.result === entry.id)?.focus({preventScroll: true});
    });
    return item;
  });
  get("results").replaceChildren(...rows);
  get("result-count").textContent = candidates.length > rows.length ?
    "Showing " + rows.length + " of " + candidates.length + " matches. Refine your search." :
    candidates.length === 0 ? "No matching muscles." : candidates.length + " matches.";
}

function paletteStyle(choice, detail) {
  const selected = colors[choice];
  const inactive = selected?.inactive_fill ??
    (settings.styling?.inactive_fill === "hidden" ? undefined : settings.styling?.inactive_fill) ??
    colors.navy.inactive_fill;
  return {...settings.styling, ...selected, inactive_fill: detail === "hidden" ? "hidden" : inactive,
    inactive_detail: detail === "all" ? "all" : "major"};
}

function download(text, extension, type) {
  const name = current.key === "custom" ? current.data.about.sex + "-custom" : current.key;
  const url = URL.createObjectURL(new Blob([text], {type}));
  const link = element("a", {href: url, download: name + extension});
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

get("body").addEventListener("change", loadPreset);
get("angle").addEventListener("change", loadPreset);
get("load-view").addEventListener("click", () => get("view-file").click());
get("view-file").addEventListener("change", async event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  flush();
  const ticket = ++lastRequest;
  try {
    const data = JSON.parse(await file.text());
    if (ticket === lastRequest) setView(data, "custom");
  } catch (error) {
    if (ticket === lastRequest) announce(error.message, true);
  }
});

for (const [id, root, key, transform, event] of [
  ["framing", "camera", "framing", input => input.value, "change"],
  ["auto-frame", "camera", "auto_frame", input => input.checked, "change"],
  ["show-pairs", "camera", "single_symmetric_limb", input => !input.checked, "change"],
  ["zoom", "camera", "zoom", input => Number(input.value), "input"],
  ["rounding", "styling", "rounding", input => Number(input.value), "input"],
  ["gap", "styling", "gap_px", input => Number(input.value), "input"],
  ["ghost-opacity", "internal_muscles", "ghost_opacity", input => Number(input.value), "input"],
  ["highlighted-opacity", "internal_muscles", "highlighted_opacity", input => Number(input.value), "input"],
  ["canvas-width", "styling", "width", input => input.valueAsNumber, "change"],
  ["canvas-height", "styling", "height", input => input.valueAsNumber, "change"],
  ["precision", "styling", "path_precision", input => input.valueAsNumber, "change"],
  ["expose-pectoral", "styling", "expose_pectoral_origin", input => input.checked, "change"],
]) get(id).addEventListener(event, ({target}) => schedule(root, key, transform(target)));

get("isolate").addEventListener("change", ({target}) => {
  const isolate = target.value === "off" ? false : target.value;
  flush();
  const camera = {...settings.camera, isolate};
  if (!isolate) delete camera.hide_regions;
  render({...settings, camera});
});

for (const part of ["head", "arms"]) get("hide-" + part).addEventListener("change", ({target}) => {
  const checked = target.checked;
  flush();
  const hides = new Set(settings.camera?.hide_regions ?? []);
  if (checked) hides.add(part);
  else hides.delete(part);
  render({...settings, camera: {...settings.camera, hide_regions: [...hides]}});
});

for (const id of ["palette", "detail"]) get(id).addEventListener("change", () => {
  const palette = get("palette").value;
  const detail = get("detail").value;
  flush();
  render({...settings, styling: paletteStyle(palette, detail)}, true);
});
get("depth").addEventListener("change", event => {
  const mode = event.target.value;
  flush();
  const internal_muscles = typeof settings.internal_muscles === "object" ?
    {...settings.internal_muscles, mode} : mode;
  render({...settings, internal_muscles});
});
get("group").addEventListener("change", showGrouping);
get("grouping").addEventListener("change", event => {
  const mode = event.target.value;
  if (mode === "mixed" || !current) return;
  const group = get("group").value;
  flush();
  const {selectors} = current.data.taxonomy;
  const targets = new Set(selectors[group]);
  const grouping = Object.fromEntries(Object.entries(settings.anatomy_grouping ?? {})
    .filter(([id]) => !selectors[id].some(target => targets.has(target))));
  if (mode !== "default") grouping[group] = mode;
  render({...settings, anatomy_grouping: grouping});
});
get("add").addEventListener("click", () => {
  if (!current) return;
  get("search").value = "";
  showResults();
  get("picker").showModal();
  get("search").focus();
});
get("search").addEventListener("input", showResults);
const stage = get("preview");
const normalized = index => ((index % surfacePresets.length) + surfacePresets.length) % surfacePresets.length;
const angleIndex = () => {
  const selected = surfacePresets.findIndex(item => item.id === get("angle").value);
  return selected < 0 ? normalized(Math.round((current?.data.about.yaw ?? 0) / (360 / surfacePresets.length))) :
    selected;
};
function rotateTo(index) {
  const angle = surfacePresets[normalized(index)].id;
  if (get("angle").value === angle) return;
  get("angle").value = angle;
  loadPreset({quiet: true});
}

stage.addEventListener("pointerdown", event => {
  if (!current || current.data.about.cutaway || event.button !== 0 || event.isPrimary === false) return;
  gesture = {id: event.pointerId, x: event.clientX, y: event.clientY, index: angleIndex(), active: false};
});
stage.addEventListener("pointermove", event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  if (!gesture.active) {
    if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(event.clientY - gesture.y)) return;
    gesture.active = true;
    stage.setPointerCapture(event.pointerId);
    stage.classList.add("dragging");
  }
  rotateTo(gesture.index - Math.round(dx / 28));
});
function endGesture(event) {
  if (gesture?.id !== event.pointerId) return;
  if (gesture.active) suppressClick = performance.now() + 220;
  stage.classList.remove("dragging");
  gesture = undefined;
}
for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) stage.addEventListener(event, endGesture);
stage.addEventListener("pointerleave", event => {
  if (!gesture?.active) endGesture(event);
});
stage.addEventListener("keydown", event => {
  if (current?.data.about.cutaway || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
  event.preventDefault();
  rotateTo(angleIndex() + (event.key === "ArrowRight" ? 1 : -1));
});
stage.addEventListener("click", event => {
  if (performance.now() < suppressClick) return;
  const id = event.target.closest("[data-muscle-id]")?.dataset.muscleId;
  if (id) {
    changeSelection(id, true);
    focusRow(id);
  }
});
for (const [id, values] of [["reset", previewHighlights], ["clear", {}]]) {
  get(id).addEventListener("click", () => {
    flush();
    const highlights = Object.fromEntries(Object.entries(values).filter(([key]) => current?.entries.has(key)));
    render({...settings, highlights}, true);
  });
}
get("apply").addEventListener("click", () => {
  const text = get("config").value;
  flush();
  try {
    render(JSON.parse(text), true);
  } catch (error) {
    announce(error.message, true);
  }
});
get("export").addEventListener("click", () => {
  flush();
  if (mounted) download(mounted.toSVG(), ".svg", "image/svg+xml");
});
get("save-config").addEventListener("click", () => {
  flush();
  if (mounted) download(JSON.stringify(settings, null, 2) + "\n", "-settings.json", "application/json");
});
for (const [label, cutaway] of [["Surface angles", false], ["Regional cutaways", true]]) {
  const group = element("optgroup", {label});
  for (const view of presets.filter(view => Boolean(view.cutaway) === cutaway)) putOption(group, view.id, view.label);
  if (group.children.length) get("angle").append(group);
}
for (const [id, label] of Object.entries(REGION_LABELS)) putOption(get("isolate"), id, label);
await loadPreset();
