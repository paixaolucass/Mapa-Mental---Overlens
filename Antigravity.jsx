import { useState, useRef } from "react";
import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

// ─── SAVED API KEYS ───────────────────────────────────────────────────────────
// As chaves são gerenciadas via localStorage de cada usuário — não ficam no código.

// ─── THEMES ──────────────────────────────────────────────────────────────────
const THEMES = {
  overlens: { bg:"#000",    text:"#fff",    card:"#111",    border:"#2a2a2a", accent:"#ffffff", sub:"#555", name:"Overlens" },
  neon:     { bg:"#06060f", text:"#f0f0ff", card:"#0d0d2b", border:"#4c1d95", accent:"#a78bfa", sub:"#6d28d9", name:"Neon" },
  minimal:  { bg:"#f5f5f5", text:"#111",    card:"#fff",    border:"#d4d4d4", accent:"#111111", sub:"#737373", name:"Minimal" },
  forest:   { bg:"#030b03", text:"#dcfce7", card:"#0a1a0a", border:"#166534", accent:"#4ade80", sub:"#15803d", name:"Floresta" },
};

// ─── BRANCH PALETTE ───────────────────────────────────────────────────────────
const BRANCH_PALETTE = ["#ffffff","#a78bfa","#60a5fa","#34d399","#fb923c","#f472b6","#facc15","#38bdf8"];

// ─── BEZIER PATH ─────────────────────────────────────────────────────────────
function bp(x1, y1, x2, y2) {
  const dx = (x2 - x1) * 0.55;
  return `M${x1},${y1} C${x1+dx},${y1} ${x2-dx},${y2} ${x2},${y2}`;
}

// ─── LAYOUT ENGINE ────────────────────────────────────────────────────────────
// opts: { branchX, childX, branchGap, childGap, estH }
function buildLayout(branches, opts = {}) {
  const {
    branchX   = 310,
    childX    = 570,
    branchGap = 80,
    childGap  = 24,
    estH      = (c) => {
      const INNER = 190;
      const lCPL  = Math.floor(INNER / 6.2);
      const dCPL  = Math.floor(INNER / 5.3);
      const ll = Math.ceil((c.label  || "").length / lCPL) || 1;
      const dl = Math.ceil((c.detail || "").length / dCPL) || 1;
      return Math.ceil(16 + 4 + ll*13.5 + (c.detail ? 4 : 0) + dl*13.2) + 16;
    },
  } = opts;

  // Greedy bin-packing: assign each branch to the shorter side + tag _originalIdx for stable colors
  let rH = 0, lH = 0;
  const rights = [], lefts = [];
  branches.forEach((b, i) => {
    const h = Math.max(52, (b.children||[]).reduce((s,c) => s + estH(c) + childGap, 0) - childGap);
    const tagged = { ...b, _originalIdx: i };
    if (rH <= lH) { rights.push(tagged); rH += h + branchGap; }
    else          { lefts.push(tagged);  lH += h + branchGap; }
  });

  function layoutSide(arr, side) {
    const sign   = side === "right" ? 1 : -1;
    const groups = arr.map(b => {
      const kids = b.children || [];
      let cy = 0;
      const positioned = kids.map(c => {
        const h = estH(c);
        const pos = { ...c, relY: cy + h / 2, h };
        cy += h + childGap;
        return pos;
      });
      const totalH = Math.max(52, cy - childGap);
      return { ...b, totalH, positioned };
    });

    const totalStack = groups.reduce((s, g) => s + g.totalH, 0)
                     + branchGap * (groups.length - 1);
    let cursor = -totalStack / 2;

    return groups.map(g => {
      const by         = cursor + g.totalH / 2;
      const childStart = cursor;
      cursor += g.totalH + branchGap;
      return {
        ...g,
        x: sign * branchX,
        y: by,
        side,
        kids: g.positioned.map(c => ({
          ...c,
          x: sign * childX,
          y: childStart + c.relY,
          h: c.h,
        })),
      };
    });
  }

  return [...layoutSide(rights, "right"), ...layoutSide(lefts, "left")];
}

// ─── PORTRAIT MAP ─────────────────────────────────────────────────────────────
const P = {
  mapW: 1500, brandH: 64,
  cnw: 220, cnh: 82,
  bnw: 200, bnh: 56,
  knw: 210,
  pad: 80,
  branchX: 310, childX: 570, branchGap: 80, childGap: 24,
  fCenter: 15, fBranch: 11, fLabel: 10, fDetail: 8.5, fBrand: 20, fSub: 9,
};

function MindMap({ data, t, mapRef, colorMode, editingNode, setEditingNode, commitEdit }) {
  const layout = buildLayout(data.branches || [], {
    branchX: P.branchX, childX: P.childX,
    branchGap: P.branchGap, childGap: P.childGap,
    estH: (c) => {
      const INNER = P.knw - 20;
      const lCPL  = Math.floor(INNER / 6.2);
      const dCPL  = Math.floor(INNER / 5.3);
      const ll = Math.ceil((c.label  || "").length / lCPL) || 1;
      const dl = Math.ceil((c.detail || "").length / dCPL) || 1;
      return Math.ceil(16 + 4 + ll*13.5 + (c.detail ? 4 : 0) + dl*13.2) + 16;
    },
  });
  const CX = P.mapW / 2;
  const ff = "system-ui,-apple-system,sans-serif";
  const getBranchColor = (b) => colorMode === "color" ? BRANCH_PALETTE[b._originalIdx % 8] : t.accent;

  const extents = layout.flatMap(b => [
    b.y, ...b.kids.map(k => k.y - k.h / 2), ...b.kids.map(k => k.y + k.h / 2),
  ]);
  const rawMin = extents.length ? Math.min(...extents) : -200;
  const rawMax = extents.length ? Math.max(...extents) : 200;
  const H  = Math.max(700, (rawMax - rawMin) + P.pad * 2 + P.brandH);
  const CY = -rawMin + P.pad + P.brandH;

  const editInputSt = (extra) => ({
    background: "transparent", border: "none", outline: "none",
    borderBottom: `1px solid rgba(128,128,128,0.4)`,
    fontFamily: ff, width: "100%", ...extra,
  });

  return (
    <div ref={mapRef} style={{ width: P.mapW, height: H, position: "relative", background: t.bg, fontFamily: ff }}>

      {/* ── BRAND HEADER */}
      <div style={{
        position: "absolute", top: 0, left: 0, right: 0, height: P.brandH,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "0 36px", borderBottom: `1px solid ${t.border}`, zIndex: 3,
      }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
          <span style={{ fontSize: P.fBrand, fontWeight: 900, letterSpacing: "0.32em", color: t.accent }}>OVERLENS</span>
          <span style={{ fontSize: P.fSub, letterSpacing: "0.22em", color: t.sub }}>MAPA MENTAL</span>
        </div>
        <span style={{ fontSize: P.fSub, letterSpacing: "0.14em", color: t.sub }}>
          {(data.center || "").toUpperCase()}
        </span>
      </div>

      {/* ── SVG LINES */}
      <svg style={{ position: "absolute", inset: 0, width: P.mapW, height: H, pointerEvents: "none" }}>
        {layout.map((b, i) => {
          const r   = b.side === "right";
          const cx1 = r ? CX + P.cnw / 2 : CX - P.cnw / 2;
          const bx2 = r ? CX + b.x - P.bnw / 2 : CX + b.x + P.bnw / 2;
          const bx1 = r ? CX + b.x + P.bnw / 2 : CX + b.x - P.bnw / 2;
          const col = getBranchColor(b);
          return (
            <g key={i}>
              <path d={bp(cx1, CY, bx2, CY + b.y)} fill="none" stroke={col} strokeWidth="1.5" opacity="0.4" />
              {b.kids.map((k, j) => {
                const kx2 = r ? CX + k.x - P.knw / 2 : CX + k.x + P.knw / 2;
                return <path key={j} d={bp(bx1, CY + b.y, kx2, CY + k.y)} fill="none" stroke={col} strokeWidth="1" strokeDasharray="4,3" opacity="0.35" />;
              })}
            </g>
          );
        })}
      </svg>

      {/* ── CENTER NODE */}
      <div style={{
        position: "absolute", left: CX - P.cnw / 2, top: CY - P.cnh / 2,
        width: P.cnw, height: P.cnh,
        background: t.accent, color: t.bg, borderRadius: 12,
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        textAlign: "center", padding: "12px 14px", boxSizing: "border-box", zIndex: 2,
      }}>
        {editingNode?.type === "center" ? (
          <input
            autoFocus
            defaultValue={data.center}
            onBlur={e => commitEdit(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") { e.preventDefault(); commitEdit(e.target.value); }
              if (e.key === "Escape") setEditingNode(null);
            }}
            style={editInputSt({ color: t.bg, fontSize: P.fCenter, fontWeight: 800, letterSpacing: "0.1em", textAlign: "center", borderBottomColor: "rgba(0,0,0,0.3)" })}
          />
        ) : (
          <div
            style={{ fontSize: P.fCenter, fontWeight: 800, letterSpacing: "0.1em", lineHeight: 1.2, cursor: "text" }}
            onClick={() => setEditingNode({ type: "center" })}
          >{data.center}</div>
        )}
      </div>

      {/* ── BRANCHES + CHILDREN */}
      {layout.map((b, i) => {
        const col = getBranchColor(b);
        const isBranchEditing = editingNode?.type === "branch" && editingNode.branchIdx === b._originalIdx;
        return (
          <div key={i}>
            <div style={{
              position: "absolute", left: CX + b.x - P.bnw / 2, top: CY + b.y - P.bnh / 2,
              width: P.bnw, minHeight: P.bnh,
              background: t.card, border: `1px solid ${col}`, borderRadius: 8,
              display: "flex", alignItems: "center", gap: 8, padding: "8px 12px",
              boxSizing: "border-box", zIndex: 2,
            }}>
              <span style={{ background: col, borderRadius: 3, padding: "2px 5px", fontSize: 8, letterSpacing: "0.14em", color: t.bg, fontWeight: 700, flexShrink: 0 }}>{b.icon}</span>
              {isBranchEditing ? (
                <input
                  autoFocus
                  defaultValue={b.label}
                  onBlur={e => commitEdit(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter") { e.preventDefault(); commitEdit(e.target.value); }
                    if (e.key === "Escape") setEditingNode(null);
                  }}
                  style={editInputSt({ color: t.text, fontSize: P.fBranch, fontWeight: 700, letterSpacing: "0.04em" })}
                />
              ) : (
                <span
                  style={{ fontSize: P.fBranch, fontWeight: 700, color: t.text, letterSpacing: "0.04em", lineHeight: 1.35, wordBreak: "break-word", cursor: "text" }}
                  onClick={() => setEditingNode({ type: "branch", branchIdx: b._originalIdx, field: "label" })}
                >{b.label}</span>
              )}
            </div>
            {b.kids.map((k, j) => {
              const isLabelEditing = editingNode?.type === "child" && editingNode.branchIdx === b._originalIdx && editingNode.childIdx === j && editingNode.field === "label";
              const isDetailEditing = editingNode?.type === "child" && editingNode.branchIdx === b._originalIdx && editingNode.childIdx === j && editingNode.field === "detail";
              return (
                <div key={j} style={{
                  position: "absolute", left: CX + k.x - P.knw / 2, top: CY + k.y - k.h / 2,
                  width: P.knw, background: t.card, border: `1px solid ${t.border}`,
                  borderLeft: `2px solid ${col}`,
                  borderRadius: 6, padding: "8px 10px", boxSizing: "border-box", zIndex: 2,
                }}>
                  <div style={{ display: "flex", gap: 5, alignItems: "flex-start" }}>
                    <span style={{ color: col, fontSize: 13, lineHeight: "15px", flexShrink: 0 }}>·</span>
                    <div style={{ width: "100%" }}>
                      {isLabelEditing ? (
                        <input
                          autoFocus
                          defaultValue={k.label}
                          onBlur={e => commitEdit(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter") { e.preventDefault(); commitEdit(e.target.value); }
                            if (e.key === "Escape") setEditingNode(null);
                          }}
                          style={editInputSt({ color: t.text, fontSize: P.fLabel, fontWeight: 700, letterSpacing: "0.04em" })}
                        />
                      ) : (
                        <div
                          style={{ fontSize: P.fLabel, fontWeight: 700, color: t.text, letterSpacing: "0.04em", lineHeight: 1.35, wordBreak: "break-word", cursor: "text" }}
                          onClick={() => setEditingNode({ type: "child", branchIdx: b._originalIdx, childIdx: j, field: "label" })}
                        >{k.label}</div>
                      )}
                      {isDetailEditing ? (
                        <textarea
                          autoFocus
                          defaultValue={k.detail}
                          rows={3}
                          onBlur={e => commitEdit(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Escape") setEditingNode(null);
                          }}
                          style={editInputSt({ color: t.sub, fontSize: P.fDetail, lineHeight: 1.55, marginTop: 4, resize: "vertical", display: "block" })}
                        />
                      ) : (
                        k.detail && (
                          <div
                            style={{ fontSize: P.fDetail, color: t.sub, marginTop: 4, lineHeight: 1.55, wordBreak: "break-word", cursor: "text" }}
                            onClick={() => setEditingNode({ type: "child", branchIdx: b._originalIdx, childIdx: j, field: "detail" })}
                          >{k.detail}</div>
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// ─── LANDSCAPE MAP ────────────────────────────────────────────────────────────
const L = {
  mapW: 1920, brandH: 64,
  cnw: 220, cnh: 82,
  bnw: 224, bnh: 56,
  knw: 236,
  pad: 80,
  branchX: 420, childX: 760, branchGap: 60, childGap: 20,
  fCenter: 15, fBranch: 11, fLabel: 10, fDetail: 8.5, fBrand: 20, fSub: 9,
};

function MindMapLandscape({ data, t, mapRefL, colorMode }) {
  const layout = buildLayout(data.branches || [], {
    branchX: L.branchX, childX: L.childX,
    branchGap: L.branchGap, childGap: L.childGap,
    estH: (c) => {
      const INNER = L.knw - 20;
      const lCPL  = Math.floor(INNER / 6.2);
      const dCPL  = Math.floor(INNER / 5.3);
      const ll = Math.ceil((c.label  || "").length / lCPL) || 1;
      const dl = Math.ceil((c.detail || "").length / dCPL) || 1;
      return Math.ceil(16 + 4 + ll*13.5 + (c.detail ? 4 : 0) + dl*13.2) + 16;
    },
  });
  const CX = L.mapW / 2;
  const ff = "system-ui,-apple-system,sans-serif";
  const getBranchColor = (b) => colorMode === "color" ? BRANCH_PALETTE[b._originalIdx % 8] : t.accent;

  const extents = layout.flatMap(b => [
    b.y, ...b.kids.map(k => k.y - k.h / 2), ...b.kids.map(k => k.y + k.h / 2),
  ]);
  const rawMin = extents.length ? Math.min(...extents) : -200;
  const rawMax = extents.length ? Math.max(...extents) : 200;
  const H  = Math.max(700, (rawMax - rawMin) + L.pad * 2 + L.brandH);
  const CY = -rawMin + L.pad + L.brandH;

  return (
    <div ref={mapRefL} style={{ width: L.mapW, height: H, position: "relative", background: t.bg, fontFamily: ff }}>

      {/* ── BRAND HEADER */}
      <div style={{
        position: "absolute", top: 0, left: 0, right: 0, height: L.brandH,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "0 36px", borderBottom: `1px solid ${t.border}`, zIndex: 3,
      }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
          <span style={{ fontSize: L.fBrand, fontWeight: 900, letterSpacing: "0.32em", color: t.accent }}>OVERLENS</span>
          <span style={{ fontSize: L.fSub, letterSpacing: "0.22em", color: t.sub }}>MAPA MENTAL</span>
        </div>
        <span style={{ fontSize: L.fSub, letterSpacing: "0.14em", color: t.sub }}>
          {(data.center || "").toUpperCase()}
        </span>
      </div>

      {/* ── SVG LINES */}
      <svg style={{ position: "absolute", inset: 0, width: L.mapW, height: H, pointerEvents: "none" }}>
        {layout.map((b, i) => {
          const r   = b.side === "right";
          const cx1 = r ? CX + L.cnw / 2 : CX - L.cnw / 2;
          const bx2 = r ? CX + b.x - L.bnw / 2 : CX + b.x + L.bnw / 2;
          const bx1 = r ? CX + b.x + L.bnw / 2 : CX + b.x - L.bnw / 2;
          const col = getBranchColor(b);
          return (
            <g key={i}>
              <path d={bp(cx1, CY, bx2, CY + b.y)} fill="none" stroke={col} strokeWidth="1.5" opacity="0.4" />
              {b.kids.map((k, j) => {
                const kx2 = r ? CX + k.x - L.knw / 2 : CX + k.x + L.knw / 2;
                return <path key={j} d={bp(bx1, CY + b.y, kx2, CY + k.y)} fill="none" stroke={col} strokeWidth="1" strokeDasharray="4,3" opacity="0.35" />;
              })}
            </g>
          );
        })}
      </svg>

      {/* ── CENTER NODE */}
      <div style={{
        position: "absolute", left: CX - L.cnw / 2, top: CY - L.cnh / 2,
        width: L.cnw, height: L.cnh,
        background: t.accent, color: t.bg, borderRadius: 12,
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        textAlign: "center", padding: "12px 14px", boxSizing: "border-box", zIndex: 2,
      }}>
        <div style={{ fontSize: L.fCenter, fontWeight: 800, letterSpacing: "0.1em", lineHeight: 1.2 }}>{data.center}</div>
      </div>

      {/* ── BRANCHES + CHILDREN */}
      {layout.map((b, i) => {
        const col = getBranchColor(b);
        return (
          <div key={i}>
            <div style={{
              position: "absolute", left: CX + b.x - L.bnw / 2, top: CY + b.y - L.bnh / 2,
              width: L.bnw, minHeight: L.bnh,
              background: t.card, border: `1px solid ${col}`, borderRadius: 8,
              display: "flex", alignItems: "center", gap: 8, padding: "8px 12px",
              boxSizing: "border-box", zIndex: 2,
            }}>
              <span style={{ background: col, borderRadius: 3, padding: "2px 5px", fontSize: 8, letterSpacing: "0.14em", color: t.bg, fontWeight: 700, flexShrink: 0 }}>{b.icon}</span>
              <span style={{ fontSize: L.fBranch, fontWeight: 700, color: t.text, letterSpacing: "0.04em", lineHeight: 1.35, wordBreak: "break-word" }}>{b.label}</span>
            </div>
            {b.kids.map((k, j) => (
              <div key={j} style={{
                position: "absolute", left: CX + k.x - L.knw / 2, top: CY + k.y - k.h / 2,
                width: L.knw, background: t.card, border: `1px solid ${t.border}`,
                borderLeft: `2px solid ${col}`,
                borderRadius: 6, padding: "8px 10px", boxSizing: "border-box", zIndex: 2,
              }}>
                <div style={{ display: "flex", gap: 5, alignItems: "flex-start" }}>
                  <span style={{ color: col, fontSize: 13, lineHeight: "15px", flexShrink: 0 }}>·</span>
                  <div>
                    <div style={{ fontSize: L.fLabel, fontWeight: 700, color: t.text, letterSpacing: "0.04em", lineHeight: 1.35, wordBreak: "break-word" }}>{k.label}</div>
                    {k.detail && <div style={{ fontSize: L.fDetail, color: t.sub, marginTop: 4, lineHeight: 1.55, wordBreak: "break-word" }}>{k.detail}</div>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// ─── EXPORT ──────────────────────────────────────────────────────────────────
async function exportDownload(portraitRef, landscapeRef, title, bgColor, mode, fmt, onStart, onEnd) {
  onStart();
  try {
    const isLandscape = mode === "landscape";
    const el = isLandscape ? landscapeRef.current : portraitRef.current;
    if (!el) return;

    const src = await html2canvas(el, {
      backgroundColor: bgColor,
      scale:        2,
      useCORS:      true,
      logging:      false,
      width:        el.offsetWidth,
      height:       el.offsetHeight,
      windowWidth:  el.offsetWidth,
      windowHeight: el.offsetHeight,
      x: 0,
      y: 0,
    });

    let finalCanvas;
    if (isLandscape) {
      const outW = Math.round(src.width  * 0.5);
      const outH = Math.round(src.height * 0.5);
      finalCanvas = document.createElement("canvas");
      finalCanvas.width  = outW;
      finalCanvas.height = outH;
      const ctx = finalCanvas.getContext("2d");
      ctx.imageSmoothingEnabled  = true;
      ctx.imageSmoothingQuality  = "high";
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(src, 0, 0, outW, outH);
    } else {
      finalCanvas = src;
    }

    const slug = (title || "mapa-mental").toLowerCase().replace(/\s+/g, "-");

    if (fmt === "pdf") {
      const DPI  = 96;
      const toMm = px => px * 25.4 / DPI;
      const wMm  = toMm(finalCanvas.width);
      const hMm  = toMm(finalCanvas.height);
      const pdf  = new jsPDF({
        orientation: wMm > hMm ? "landscape" : "portrait",
        unit: "mm",
        format: [wMm, hMm],
      });
      pdf.addImage(finalCanvas.toDataURL("image/png"), "PNG", 0, 0, wMm, hMm);
      pdf.save(`${slug}-${mode}.pdf`);
    } else {
      const link = document.createElement("a");
      link.download = `${slug}-${mode}.png`;
      link.href = finalCanvas.toDataURL("image/png");
      link.click();
    }
  } catch (e) {
    console.error("Export error:", e);
  } finally {
    onEnd();
  }
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function Antigravity() {
  const [themeKey,      setThemeKey]      = useState("overlens");
  const [tab,           setTab]           = useState("gerar");
  const [inputText,     setInputText]     = useState("");
  const [apiKey,        setApiKey]        = useState("");
  const [apiName,       setApiName]       = useState("");
  const [savedApis,     setSavedApis]     = useState(() => {
    try { return JSON.parse(localStorage.getItem("antigravity_apis") || "[]"); }
    catch { return []; }
  });
  const [mapData,       setMapData]       = useState(null);
  const [loading,       setLoading]       = useState(false);
  const [exportingMode, setExportingMode] = useState(null);
  const [downloadFmt,   setDownloadFmt]   = useState("png");
  const [error,         setError]         = useState("");
  const [editingNode,   setEditingNode]   = useState(null);
  const [colorMode,     setColorMode]     = useState("mono"); // "mono" | "color"

  const mapRef  = useRef(null);
  const mapRefL = useRef(null);

  const t  = THEMES[themeKey];
  const ff = "system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";

  // ── Commit inline edit
  const commitEdit = (val) => {
    if (!editingNode) return;
    const { type, branchIdx, childIdx, field } = editingNode;
    setMapData(prev => {
      const next = {
        ...prev,
        branches: prev.branches.map((b, bi) => {
          if (type === "branch" && bi === branchIdx) return { ...b, [field]: val };
          if (type === "child"  && bi === branchIdx)
            return { ...b, children: b.children.map((c, ci) => ci === childIdx ? { ...c, [field]: val } : c) };
          return b;
        }),
      };
      if (type === "center") next.center = val;
      return next;
    });
    setEditingNode(null);
  };

  // ── Save API key to localStorage
  const saveApi = () => {
    const name = apiName.trim() || "Minha API";
    const key  = apiKey.trim();
    if (!key) { setError("Cole uma chave de API antes de salvar."); return; }
    const updated = [...savedApis.filter(a => a.key !== key), { name, key }];
    setSavedApis(updated);
    localStorage.setItem("antigravity_apis", JSON.stringify(updated));
    setApiName("");
  };

  // ── AI generation
  const generate = async () => {
    if (!inputText.trim()) { setError("Insira o conteúdo que deseja mapear."); return; }
    if (!apiKey.trim())    { setError("Insira sua chave de API da OpenAI."); return; }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          max_tokens: 8192,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content: `You are an expert mind map architect and information designer specializing in visual learning and knowledge retention.

Your task is to transform any given content into a comprehensive, detailed mind map JSON structure — preserving ALL key information, concepts, topics, names, numbers, dates, and details from the original content. NEVER summarize to the point of losing information. If the original has 8 blocks, represent all 8. If it has specific numbers, names, steps or quotes, keep them.

CRITICAL RULES:
- Preserve EVERY concept, topic, subtopic and detail from the original
- Do NOT merge, cut or omit blocks to make it "cleaner"
- If content has 8 sections, create 8 branches or distribute them fully across branches
- Each child node must carry real, specific information — not vague summaries
- Numbers, names, dates, percentages, steps and examples must be kept exactly as they appear
- Children should be as detailed as needed — do not artificially limit them
- All output text must be in Portuguese Brazil

Return ONLY raw JSON, no markdown, no backticks, no explanation. Use this structure:

{
  "center": "concise title of the content (max 6 words, in Portuguese Brazil)",
  "branches": [
    {
      "label": "Main topic or section name",
      "icon": "01",
      "children": [
        {
          "label": "Specific subtopic or concept",
          "detail": "Complete and specific explanation preserving all original details, names, numbers and context"
        }
      ]
    }
  ]
}

GUIDELINES FOR BRANCHES:
- Group content logically by theme, section or category
- Create as many branches as needed to represent the full content (minimum 2, no maximum)
- Each branch represents a major theme or section of the original content
- Never flatten everything into 3 branches if content has more distinct topics

GUIDELINES FOR CHILDREN:
- Create as many children as needed per branch — do not cap at 5 if there is more content
- Each child must have a clear label and a detailed, informative description
- Preserve specific data points: names, roles, dates, steps, quantities, prices, etc.
- Write details as complete sentences in Portuguese Brazil

QUALITY CHECK before returning:
- Did I represent ALL sections of the original content?
- Did I preserve specific names, numbers and details?
- Are the details informative enough for someone who hasn't read the original?
- Is every branch and child meaningful and non-redundant?`,
            },
            {
              role: "user",
              content: `Transform this content into a full mind map. Represent EVERY block and section — do not omit or merge anything:\n\n${inputText}`,
            },
          ],
        }),
      });

      if (!res.ok) {
        const e = await res.json();
        throw new Error(e.error?.message || `Erro HTTP ${res.status}`);
      }

      const body   = await res.json();
      const raw    = body.choices[0].message.content.replace(/```json\n?|```\n?/g, "").trim();
      const parsed = JSON.parse(raw);
      setMapData(parsed);
      setEditingNode(null);
      setTab("resultado");
    } catch (err) {
      setError(err.message || "Erro ao gerar o mapa. Tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  // ── Shared styles
  const inputSt = {
    width: "100%", background: t.card, border: `1px solid ${t.border}`,
    borderRadius: 6, padding: "11px 14px", color: t.text,
    fontSize: 13, outline: "none", boxSizing: "border-box", fontFamily: "inherit",
  };
  const btn = (primary, disabled) => ({
    padding: "8px 16px",
    background: disabled ? t.border : primary ? t.accent : "transparent",
    color:      disabled ? t.sub    : primary ? t.bg     : t.sub,
    border:     primary ? "none" : `1px solid ${t.border}`,
    borderRadius: 4, cursor: disabled ? "not-allowed" : "pointer",
    fontSize: 10, letterSpacing: "0.1em", fontWeight: primary ? 700 : 400,
    opacity: disabled ? 0.6 : 1, transition: "all 0.2s",
  });

  const doExport = (mode) => {
    setEditingNode(null);
    setTimeout(() => exportDownload(mapRef, mapRefL, mapData.center, t.bg, mode, downloadFmt,
      () => setExportingMode(mode), () => setExportingMode(null)), 80);
  };

  return (
    <div style={{ minHeight: "100vh", background: t.bg, color: t.text, fontFamily: ff }}>

      {/* ── HEADER */}
      <header style={{
        borderBottom: `1px solid ${t.border}`, padding: "18px 32px",
        display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12,
      }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "0.22em" }}>ANTIGRAVITY</div>
          <div style={{ fontSize: 9, color: t.sub, letterSpacing: "0.14em", marginTop: 3 }}>GERADOR DE MAPAS MENTAIS</div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {Object.entries(THEMES).map(([k, v]) => (
            <button key={k} onClick={() => setThemeKey(k)} style={{
              padding: "5px 11px",
              background: themeKey === k ? t.accent : "transparent",
              color:      themeKey === k ? t.bg     : t.sub,
              border: `1px solid ${themeKey === k ? t.accent : t.border}`,
              borderRadius: 4, cursor: "pointer", fontSize: 9, letterSpacing: "0.1em", fontWeight: 600,
            }}>{v.name.toUpperCase()}</button>
          ))}
        </div>
      </header>

      {/* ── TABS */}
      <nav style={{ borderBottom: `1px solid ${t.border}`, padding: "0 32px", display: "flex" }}>
        {[["gerar", "Gerar Mapa"], ["resultado", "Resultado"]].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{
            padding: "14px 22px", background: "transparent",
            color: tab === id ? t.text : t.sub, border: "none",
            borderBottom: tab === id ? `2px solid ${t.accent}` : "2px solid transparent",
            cursor: "pointer", fontSize: 11, letterSpacing: "0.09em",
            fontWeight: tab === id ? 700 : 400, marginBottom: "-1px",
          }}>{label.toUpperCase()}</button>
        ))}
      </nav>

      {/* ── MAIN */}
      <main style={{ padding: "60px 32px", display: "flex", justifyContent: "center" }}>

        {/* TAB: Gerar */}
        {tab === "gerar" && (
          <div style={{ maxWidth: 520, width: "100%", display: "flex", flexDirection: "column" }}>

            {/* Hero */}
            <div style={{ textAlign: "center", marginBottom: 40 }}>
              <div style={{ fontSize: 9, letterSpacing: "0.3em", color: t.sub, marginBottom: 14 }}>
                GERADOR DE MAPAS MENTAIS
              </div>
              <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.15, marginBottom: 14 }}>
                Transforme conteúdo em mapas visuais
              </div>
              <div style={{ fontSize: 13, color: t.sub, lineHeight: 1.65 }}>
                Cole qualquer texto e a IA identifica temas, relações e estrutura tudo em um mapa navegável.
              </div>
            </div>

            {/* Card */}
            <div style={{
              background: t.card, border: `1px solid ${t.border}`,
              borderRadius: 12, padding: "36px 40px",
            }}>

              {/* API key */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <label style={{ fontSize: 10, letterSpacing: "0.12em", color: t.sub }}>CHAVE DA API OPENAI</label>
                {savedApis.length > 0 && (
                  <select onChange={e => { if (e.target.value) setApiKey(e.target.value); }} style={{
                    background: t.card, border: `1px solid ${t.border}`, color: t.sub,
                    borderRadius: 4, padding: "3px 8px", fontSize: 9, cursor: "pointer",
                    outline: "none", fontFamily: "inherit",
                  }}>
                    <option value="">APIs SALVAS ▾</option>
                    {savedApis.map((a, i) => <option key={i} value={a.key}>{a.name}</option>)}
                  </select>
                )}
              </div>
              <input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)}
                placeholder="sk-proj-..."
                style={{ ...inputSt, borderRadius: 8, marginBottom: 10, fontFamily: "monospace" }} />

              {/* Save API row */}
              <div style={{ display: "flex", gap: 8, marginBottom: 28 }}>
                <input
                  value={apiName} onChange={e => setApiName(e.target.value)}
                  placeholder="Nome para esta chave (ex: Minha API)"
                  style={{ ...inputSt, borderRadius: 8, flex: 1, fontSize: 11 }}
                />
                <button onClick={saveApi} style={{
                  background: "transparent", border: `1px solid ${t.border}`, color: t.sub,
                  borderRadius: 8, padding: "0 16px", fontSize: 9, fontWeight: 700,
                  letterSpacing: "0.12em", cursor: "pointer", whiteSpace: "nowrap",
                  fontFamily: "inherit", transition: "all 0.2s",
                }}>
                  SALVAR API
                </button>
              </div>

              {/* Divider */}
              <div style={{ borderTop: `1px solid ${t.border}`, marginBottom: 28 }} />

              {/* Content */}
              <label style={{ display: "block", fontSize: 10, letterSpacing: "0.12em", marginBottom: 6, color: t.sub }}>CONTEÚDO PARA MAPEAR</label>
              <textarea value={inputText} onChange={e => setInputText(e.target.value)}
                placeholder="Cole aqui um texto, artigo, transcrição, anotações ou qualquer conteúdo que deseje transformar em mapa mental..."
                rows={10} style={{ ...inputSt, borderRadius: 8, resize: "vertical", marginBottom: 20 }} />

              {error && (
                <div style={{
                  background: "rgba(220,38,38,0.1)", border: "1px solid rgba(220,38,38,0.4)",
                  borderRadius: 6, padding: "11px 14px", marginBottom: 16,
                  fontSize: 12, color: "#f87171", lineHeight: 1.5,
                }}>{error}</div>
              )}

              <button onClick={generate} disabled={loading} style={{
                width: "100%", padding: 16,
                background: loading ? t.border : t.accent, color: loading ? t.sub : t.bg,
                border: "none", borderRadius: 8, cursor: loading ? "not-allowed" : "pointer",
                fontSize: 13, fontWeight: 700, letterSpacing: "0.14em", transition: "all 0.2s",
              }}>
                {loading ? "⏳  ANALISANDO E GERANDO MAPA..." : "→  GERAR MAPA MENTAL"}
              </button>
            </div>
          </div>
        )}

        {/* TAB: Resultado */}
        {tab === "resultado" && (
          <div>
            {mapData ? (
              <div>
                {/* Action bar */}
                <div style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  marginBottom: 20, flexWrap: "wrap", gap: 12,
                }}>
                  <div>
                    <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{mapData.center}</div>
                  </div>

                  {/* Download controls */}
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>

                    {/* Color mode toggle */}
                    <div style={{ display: "flex", border: `1px solid ${t.border}`, borderRadius: 4, overflow: "hidden" }}>
                      {[["mono", "MONO"], ["color", "COLOR"]].map(([val, label]) => (
                        <button key={val} onClick={() => setColorMode(val)} style={{
                          padding: "7px 14px", fontSize: 9, letterSpacing: "0.12em", fontWeight: 700,
                          cursor: "pointer", border: "none", transition: "all 0.2s",
                          background: colorMode === val ? t.accent : "transparent",
                          color:      colorMode === val ? t.bg     : t.sub,
                        }}>{label}</button>
                      ))}
                    </div>

                    <div style={{ width: 1, height: 28, background: t.border }} />

                    {/* Format toggle */}
                    <div style={{ display: "flex", border: `1px solid ${t.border}`, borderRadius: 4, overflow: "hidden" }}>
                      {["png", "pdf"].map(f => (
                        <button key={f} onClick={() => setDownloadFmt(f)} style={{
                          padding: "7px 14px", fontSize: 9, letterSpacing: "0.12em", fontWeight: 700,
                          cursor: "pointer", border: "none", transition: "all 0.2s",
                          background: downloadFmt === f ? t.accent : "transparent",
                          color:      downloadFmt === f ? t.bg     : t.sub,
                        }}>{f.toUpperCase()}</button>
                      ))}
                    </div>

                    <div style={{ width: 1, height: 28, background: t.border }} />

                    <button onClick={() => doExport("portrait")} disabled={!!exportingMode} style={btn(true, !!exportingMode)}>
                      {exportingMode === "portrait" ? "⏳ GERANDO..." : "↓ EM PÉ"}
                    </button>
                    <button onClick={() => doExport("landscape")} disabled={!!exportingMode} style={btn(true, !!exportingMode)}>
                      {exportingMode === "landscape" ? "⏳ GERANDO..." : "↓ WIDE 1920px"}
                    </button>
                    <button onClick={() => { setMapData(null); setEditingNode(null); setTab("gerar"); }} style={btn(false, false)}>
                      + NOVO MAPA
                    </button>
                  </div>
                </div>

                {/* Scrollable portrait map */}
                <div style={{ overflowX: "auto", overflowY: "auto", width: "100%", borderRadius: 8, border: `1px solid ${t.border}` }}>
                  <MindMap
                    data={mapData} t={t} mapRef={mapRef}
                    colorMode={colorMode}
                    editingNode={editingNode}
                    setEditingNode={setEditingNode}
                    commitEdit={commitEdit}
                  />
                </div>
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "80px 32px", color: t.sub }}>
                <div style={{ fontSize: 40, marginBottom: 16, opacity: 0.3 }}>◎</div>
                <div style={{ fontSize: 13, letterSpacing: "0.08em", marginBottom: 8, color: t.text }}>Nenhum mapa gerado ainda</div>
                <div style={{ fontSize: 11, marginBottom: 28 }}>Vá para "Gerar Mapa" e crie seu primeiro mapa mental com IA</div>
                <button onClick={() => setTab("gerar")} style={{
                  padding: "9px 24px", background: "transparent", color: t.accent,
                  border: `1px solid ${t.accent}`, borderRadius: 4, cursor: "pointer",
                  fontSize: 10, letterSpacing: "0.12em", fontWeight: 600,
                }}>→ GERAR MAPA</button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* ── HIDDEN LANDSCAPE MAP */}
      {mapData && (
        <div style={{ position: "absolute", left: -2000, top: 0, pointerEvents: "none", overflow: "visible" }}>
          <MindMapLandscape data={mapData} t={t} mapRefL={mapRefL} colorMode={colorMode} />
        </div>
      )}

      {/* ── FOOTER */}
      <footer style={{
        borderTop: `1px solid ${t.border}`, padding: "16px 32px",
        display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8,
      }}>
        <div style={{ fontSize: 9, color: t.sub, letterSpacing: "0.1em" }}>ANTIGRAVITY · OVERLENS © 2026</div>
      </footer>
    </div>
  );
}
