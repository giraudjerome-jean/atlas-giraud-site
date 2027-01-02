import React, { useEffect, useRef, useState, useCallback, useMemo, memo } from "react";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { createClient } from "@supabase/supabase-js";
import "./style.css";

const supabase = createClient(
  "https://xrnivajbifzjlwpeuisv.supabase.co",
  "sb_publishable_V4qGbrBqw1Dsda_MDfRYpA_g64pktKq"
);

const COLUMNS = "id,title_clean,address_clean,city,lat,lng,cover_file,pdf_url,type,agents,agents_label,years,deal_type";

// "Cushman & Wakefield" -> "cushman-wakefield", used in shareable links (?agent=cushman-wakefield).
const slugify = (s) =>
  (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const isPitch = (p) => p.deal_type === "pitch";

// A pitch never shows or counts for an agent: it only belongs to the "Pitchs" category.
const matchesFilter = (p, filter) => {
  if (!filter) return true;
  if (filter === "pitch") return isPitch(p);
  return !isPitch(p) && (p.agents || []).some((a) => slugify(a) === filter);
};

// "2014 : JLL + CBRE ; 2023 : Savills" -> one line per period; a single period takes the project's years.
const agentPeriods = (p) =>
  (p.agents_label || "").split(" ; ").filter(Boolean).map((part) => {
    const m = part.match(/^(\d{4}(?:–\d{4})?) : (.*)$/);
    return { years: m ? m[1] : p.years, names: (m ? m[2] : part).split(" + ") };
  });

const filterFromUrl = () => {
  const q = new URLSearchParams(window.location.search);
  if (q.get("type") === "pitch") return "pitch";
  return slugify(q.get("agent"));
};

function AtlasMap({ projects, active, setActive, filter, mapApiRef }) {
  const mapEl = useRef(null);
  const mapRef = useRef(null);
  const markerLayerRef = useRef(null);

  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;

    const map = L.map(mapEl.current, {
      zoomControl: false,
      attributionControl: true,
      center: [48.865, 2.315],
      zoom: 12,
      minZoom: 4,
      maxZoom: 18,
      scrollWheelZoom: true,
      wheelPxPerZoomLevel: 520,
      wheelDebounceTime: 120,
      zoomSnap: 1,
      zoomDelta: 1,
      zoomAnimation: false,
      markerZoomAnimation: false,
      fadeAnimation: false,
      inertia: true,
    });

    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=cb1_2m15_1_93d4e86d2df587037df92b7e", {
      subdomains: "abcd",
      maxZoom: 19,
      detectRetina: false,
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 2,
      crossOrigin: true,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(map);

    L.control.zoom({ position: "bottomleft" }).addTo(map);

    markerLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    if (mapApiRef) mapApiRef.current = map;

    setTimeout(() => map.invalidateSize(), 200);

    return () => map.remove();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = markerLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    projects
      .filter((p) => filter === "all" || p.type === filter)
      .forEach((p) => {
        const isActive = active?.id === p.id;

        const isMobile = window.innerWidth < 768;
        const marker = L.circleMarker([p.lat, p.lng], {
          radius: isActive ? 10 : (isMobile ? 9 : 6),
          stroke: false,
          fillColor: "#FFFD52",
          fillOpacity: isActive ? 1 : 0.9,
          interactive: true,
        });

        if (!isMobile) {
          marker.bindTooltip(p.title_clean, {
            direction: "right",
            offset: [12, 0],
            opacity: 0.95,
            className: "atlas-tooltip",
          });
        }

        marker.on("click", () => {
          setActive(p);
          map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 14), {
            animate: true,
            duration: 0.45,
          });
        });

        marker.addTo(layer);
      });
  }, [projects, active, filter, setActive]);


  return <div ref={mapEl} className="map" />;
}

const FREE_PAGES = 9;

function PdfViewer({ url, onClose }) {
  const containerRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function render() {
      try {
        const pdfjsLib = await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs");
        pdfjsLib.GlobalWorkerOptions.workerSrc =
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs";

        const pdf = await pdfjsLib.getDocument(url).promise;
        if (cancelled) return;

        const totalPages = pdf.numPages;
        const isFullDoc = totalPages > FREE_PAGES;
        // The file name can say what the page count cannot: "_complet.pdf" for a whole
        // document of 9 pages or fewer, "_extrait.pdf" for an extract longer than that.
        const marked = url.match(/_(complet|extrait)\.pdf$/i)?.[1].toLowerCase();
        const showsAll = marked ? marked === "complet" : isFullDoc;

        for (let i = 1; i <= totalPages; i++) {
          if (cancelled) break;
          const page = await pdf.getPage(i);
          const viewport = page.getViewport({ scale: 1.6 });

          const locked = !isFullDoc && i > FREE_PAGES;

          const wrapper = document.createElement("div");
          wrapper.className = "pdf-page-wrapper" + (locked ? " pdf-page--locked" : "");

          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.display = "block";
          canvas.style.width = "100%";

          wrapper.appendChild(canvas);

          if (locked) {
            const veil = document.createElement("div");
            veil.className = "pdf-veil";
            if (i === FREE_PAGES + 1) {
              veil.innerHTML = `<span>Contacter Studio Giraud<br/><a href="mailto:contact@studiogiraud.com">contact@studiogiraud.com</a></span>`;
            }
            wrapper.appendChild(veil);
          }

          containerRef.current?.appendChild(wrapper);

          await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        }
        if (!cancelled) {
          const endCard = document.createElement("div");
          endCard.className = "pdf-end-card";
          endCard.innerHTML = showsAll
            ? `<p class="pdf-end-card__label">${totalPages} pages</p>`
            : `<p class="pdf-end-card__label">Extrait — ${marked ? totalPages : Math.min(totalPages, FREE_PAGES)} premières pages</p>`;
          containerRef.current?.appendChild(endCard);
          setLoading(false);
        }
      } catch {
        if (!cancelled) setError(true);
      }
    }
    render();
    return () => { cancelled = true; };
  }, [url]);

  useEffect(() => {
    function onKey(e) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="pdf-modal" onClick={onClose}>
      <div className="pdf-modal__inner" onClick={(e) => e.stopPropagation()}>
        <button className="pdf-modal__close" onClick={onClose}>✕</button>
        {loading && !error && <div className="pdf-modal__loading">Chargement…</div>}
        {error && <div className="pdf-modal__loading">Erreur de chargement</div>}
        <div ref={containerRef} className="pdf-modal__pages" />
      </div>
    </div>
  );
}

function ProjectOverlay({ project, onClose, onFilter }) {
  const [imgError, setImgError] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);

  useEffect(() => { setImgError(false); setPdfOpen(false); }, [project]);

  useEffect(() => {
    function onKey(e) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Lines under the title beyond what the address side already takes: the cover shrinks by as much.
  const periods = isPitch(project) ? [] : agentPeriods(project);
  const leftLines = 1 + (isPitch(project) ? 1 : periods.length);
  const rightLines = (project.address_clean ? 1 : 0) + (project.city ? 1 : 0);
  const extraLines = Math.max(0, leftLines - Math.max(1, rightLines));

  return (
    <div className="overlay" onClick={onClose}>
      <div className="overlay__card" style={{ "--extra-lines": extraLines }}>
        <div className="overlay__img-wrap">
          {!imgError ? (
            <img
              className="overlay__img"
              src={`/covers/${project.cover_file}`}
              alt={project.title_clean}
              onError={() => setImgError(true)}
            />
          ) : (
            <div className="overlay__missing">Cover à ajouter</div>
          )}
          {project.pdf_url && (
            <button
              className="overlay__pdf-btn"
              onClick={(e) => { e.stopPropagation(); setPdfOpen(true); }}
            >
              Voir le document
            </button>
          )}
        </div>

        <div className="overlay__caption">
          <div className="overlay__caption-left">
            <span className="overlay__title">{project.title_clean}</span>
            {isPitch(project) ? (
              <span className="overlay__meta">
                <button className="overlay__agent" onClick={() => onFilter("pitch")}>Pitch</button>
                {project.years && <> · {project.years}</>}
              </span>
            ) : periods.map((period, i) => (
              <span className="overlay__meta" key={i}>
                {period.names.map((name, j) => (
                  <React.Fragment key={name}>
                    {j > 0 && " + "}
                    <button className="overlay__agent" onClick={() => onFilter(slugify(name))}>{name}</button>
                  </React.Fragment>
                ))}
                {period.years && <> · {period.years}</>}
              </span>
            ))}
          </div>
          <div className="overlay__caption-right">
            {project.address_clean && <span className="overlay__address">{project.address_clean}</span>}
            {project.city && <span className="overlay__city">{project.city}</span>}
          </div>
        </div>
        {pdfOpen && (
          <PdfViewer url={project.pdf_url} onClose={() => setPdfOpen(false)} />
        )}
      </div>
    </div>
  );
}

function App() {
  const [projects, setProjects] = useState([]);
  const [active, setActive] = useState(null);
  const [intro, setIntro] = useState(true);
  const mapApiRef = useRef(null);
  const [addrQuery, setAddrQuery] = useState("");
  const [addrSuggestions, setAddrSuggestions] = useState([]);
  const addrDebounceRef = useRef(null);
  const [filter, setFilter] = useState(filterFromUrl); // "" | "pitch" | agent slug
  const [filterOpen, setFilterOpen] = useState(false);

  // Agents of the mandates, most projects first.
  const agentList = useMemo(() => {
    const counts = new Map();
    projects.forEach((p) => {
      if (!isPitch(p)) (p.agents || []).forEach((a) => counts.set(a, (counts.get(a) || 0) + 1));
    });
    return [...counts]
      .map(([name, count]) => ({ name, count, slug: slugify(name) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [projects]);
  const pitchCount = useMemo(() => projects.filter(isPitch).length, [projects]);

  // A link may carry a short name (?agent=bnp): settle on the full one, or drop an unknown one.
  useEffect(() => {
    if (!agentList.length || !filter || filter === "pitch") return;
    if (agentList.some((a) => a.slug === filter)) return;
    setFilter(agentList.find((a) => a.slug.startsWith(filter))?.slug || "");
  }, [agentList, filter]);

  const visible = useMemo(() => projects.filter((p) => matchesFilter(p, filter)), [projects, filter]);
  const filterLabel = filter === "pitch" ? "Pitchs" : agentList.find((a) => a.slug === filter)?.name || "";

  const applyFilter = useCallback((next) => {
    setFilter(next);
    setFilterOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("agent");
    url.searchParams.delete("type");
    if (next === "pitch") url.searchParams.set("type", "pitch");
    else if (next) url.searchParams.set("agent", next);
    window.history.replaceState(null, "", url);
  }, []);

  useEffect(() => {
    if (!filterOpen) return;
    const close = () => setFilterOpen(false);
    const onKey = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("click", close); window.removeEventListener("keydown", onKey); };
  }, [filterOpen]);

  useEffect(() => {
    let live = false;

    // Backup copy served with the site, used when the database is paused or slow.
    async function loadBackup() {
      if (live) return;
      try {
        const res = await fetch("/projects-backup.json");
        const backup = await res.json();
        if (!live && Array.isArray(backup)) setProjects(backup);
      } catch (e) { console.error("Backup copy error:", e); }
    }
    const slow = setTimeout(loadBackup, 2500);

    async function loadProjects() {
      const { data, error } = await supabase
        .from("projects")
        .select(COLUMNS)
        .eq("display_on_map", true)
        .not("lat", "is", null)
        .not("lng", "is", null)
        .order("title_clean", { ascending: true });

      clearTimeout(slow);
      if (error || !data?.length) {
        console.error("Supabase error:", error);
        loadBackup();
        return;
      }
      live = true;
      setProjects(data);
    }
    loadProjects();
  }, []);

  const navigate = useCallback((dir) => {
    if (!active || projects.length === 0) return;
    const idx = projects.findIndex((p) => p.id === active.id);
    const next = projects[(idx + dir + projects.length) % projects.length];
    setActive(next);
  }, [active, projects]);

  return (
    <main className={active ? "has-overlay" : ""}>
      {intro && projects.length > 0 && (
        <div className="intro" onClick={() => setIntro(false)}>
          <div className="intro__card">
            <span className="intro__count">{projects.length} projets.</span>
            <svg className="intro__smiley" viewBox="0 0 60 60" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="30" cy="30" r="28" stroke="#FFFD52" strokeWidth="2.5"/>
              <circle cx="21" cy="25" r="2.5" fill="#FFFD52"/>
              <circle cx="39" cy="25" r="2.5" fill="#FFFD52"/>
              <path d="M19 37 Q30 47 41 37" stroke="#FFFD52" strokeWidth="2.5" strokeLinecap="round"/>
            </svg>
          </div>
        </div>
      )}
      <AtlasMap
        projects={visible}
        active={active}
        setActive={setActive}
        filter="all"
        mapApiRef={mapApiRef}
      />

      <div className="addr-search">
        <input
          type="text"
          className="addr-search__input"
          placeholder="Rechercher une adresse…"
          value={addrQuery}
          onChange={e => {
            const q = e.target.value;
            setAddrQuery(q);
            if (addrDebounceRef.current) clearTimeout(addrDebounceRef.current);
            if (q.length < 2) { setAddrSuggestions([]); return; }
            addrDebounceRef.current = setTimeout(async () => {
              try {
                const needle = q.toLowerCase();
                const buildings = projects
                  .filter(p => (p.title_clean || "").toLowerCase().includes(needle))
                  .slice(0, 4)
                  .map(p => ({ label: p.title_clean, lat: p.lat, lng: p.lng, kind: "building", id: p.id }));
                const addrData = await fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(q)}&limit=4`)
                  .then(r => r.json())
                  .catch(() => ({ features: [] }));
                const addresses = (addrData.features || []).map(f => ({ label: f.properties.label, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], kind: "address" }));
                setAddrSuggestions([...buildings, ...addresses]);
              } catch { setAddrSuggestions([]); }
            }, 250);
          }}
          onKeyDown={e => { if (e.key === "Escape") { setAddrQuery(""); setAddrSuggestions([]); } }}
        />
        {addrSuggestions.length > 0 && (
          <div className="addr-search__dropdown">
            {addrSuggestions.map((s, i) => (
              <button key={i} className={`addr-search__item${s.kind === "building" ? " addr-search__item--building" : ""}`} onClick={() => {
                if (mapApiRef.current) mapApiRef.current.flyTo([s.lat, s.lng], 15, { animate: true, duration: 0.5 });
                if (s.kind === "building" && s.id) {
                  const proj = projects.find(p => p.id === s.id);
                  if (proj) setActive(proj);
                }
                setAddrQuery("");
                setAddrSuggestions([]);
              }}>{s.label}</button>
            ))}
          </div>
        )}
      </div>

      {agentList.length > 0 && (
        <div className="agent-filter" onClick={(e) => e.stopPropagation()}>
          <div className={`agent-filter__pill${filter ? " agent-filter__pill--on" : ""}`}>
            <button className="agent-filter__btn" onClick={() => setFilterOpen((o) => !o)}>
              {filterLabel || "Filtrer par agent"}
            </button>
            {filter && (
              <button className="agent-filter__clear" aria-label="Retirer le filtre" onClick={() => applyFilter("")}>✕</button>
            )}
          </div>
          {filterOpen && (
            <div className="agent-filter__dropdown">
              <button className="agent-filter__item" onClick={() => applyFilter("")}>
                <span>Tous les projets</span><span>{projects.length}</span>
              </button>
              {agentList.map((a) => (
                <button
                  key={a.slug}
                  className={`agent-filter__item${a.slug === filter ? " agent-filter__item--on" : ""}`}
                  onClick={() => applyFilter(a.slug)}
                >
                  <span>{a.name}</span><span>{a.count}</span>
                </button>
              ))}
              {pitchCount > 0 && (
                <button
                  className={`agent-filter__item${filter === "pitch" ? " agent-filter__item--on" : ""}`}
                  onClick={() => applyFilter("pitch")}
                >
                  <span>Pitchs</span><span>{pitchCount}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <header className="title">
        <div>STUDIO GIRAUD</div>
        <h1>Grand atlas des projets</h1>
      </header>

      {projects.length >= 300 && (
        <div className="project-counter">
          {visible.length} projet{visible.length > 1 ? "s" : ""}
          {filterLabel && <span className="project-counter__filter"> · {filterLabel}</span>}
        </div>
      )}

      <footer className="contact">
        <a href="https://studiogiraud.com" target="_blank" rel="noreferrer">studiogiraud.com</a>
        <span>·</span>
        <a href="mailto:contact@studiogiraud.com">contact@studiogiraud.com</a>
        <span>·</span>
        <a href="tel:+33622580445">+33 6 22 58 04 45</a>
      </footer>

      {active && (
        <ProjectOverlay
          project={active}
          onClose={() => setActive(null)}
          onFilter={applyFilter}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
