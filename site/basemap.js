/* global d3, topojson */
// The map every map view draws on: North America with state lines, zoom and pan, zoom buttons and a hover tooltip.
import { getJson } from "./shared.js";
// Maps at least this wide draw marks at full size; narrower maps shrink them.
const FULL_SIZE_WIDTH = 820;
let shapes = null;

async function fetchShapes() {
  const [us, world] = await Promise.all([getJson("states-10m.json"), getJson("countries-50m.json")]);
  return {
    countries: topojson.feature(world, world.objects.countries).features.filter((feature) => {
      const [lon, lat] = d3.geoCentroid(feature);
      return lon > -170 && lon < -50 && lat > 5;
    }),
    nation: topojson.feature(us, us.objects.nation),
    states: topojson.mesh(us, us.objects.states, (left, right) => left !== right),
    graticule: d3.geoGraticule().extent([[-180, 0], [-40, 85]]).step([10, 10])(),
  };
}

/** Loads the map shapes once for all maps. */
function loadShapes() {
  shapes ??= fetchShapes();
  return shapes;
}

/**
 * Sets up a map on an svg element.
 * svg: selector of the svg. tooltip: id of the tooltip element. zoomButtons: id prefix of the -in, -out and -reset buttons.
 * onZoom(scale) runs when the zoom level changes; onLayout() runs after the projection is fitted to the element.
 */
function create({ svg: selector, tooltip: tooltipId, zoomButtons, onZoom, onLayout }) {
  const svg = d3.select(selector);
  const root = svg.append("g");
  const baseLayer = root.append("g");
  const tooltip = document.getElementById(tooltipId);
  const projection = d3.geoConicEqualArea().parallels([29.5, 45.5]).rotate([98, 0]).center([0, 38]);
  const path = d3.geoPath(projection);
  let zoomScale = 1;
  let markScale = 1;
  let drawn = null;

  const zoom = d3.zoom().scaleExtent([0.4, 40]).on("zoom", (event) => {
    root.attr("transform", event.transform);
    if (event.transform.k !== zoomScale) {
      zoomScale = event.transform.k;
      onZoom(zoomScale);
    }
  });
  svg.call(zoom).on("dblclick.zoom", null);
  document.getElementById(zoomButtons + "-in").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1.8));
  document.getElementById(zoomButtons + "-out").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.8));
  document.getElementById(zoomButtons + "-reset").addEventListener("click", () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity));

  async function draw() {
    const geo = await loadShapes();
    baseLayer.append("path").attr("class", "graticule").datum(geo.graticule);
    baseLayer.selectAll("path.country").data(geo.countries).join("path")
      .attr("class", (country) => "country" + (country.id === "840" ? " us" : ""));
    // The world shapes are coarse along the coast; the finer US outline keeps coastal airports on land.
    baseLayer.append("path").attr("class", "country us").datum(geo.nation);
    baseLayer.append("path").attr("class", "states").datum(geo.states);
    new ResizeObserver(layout).observe(svg.node());
  }

  function layout() {
    const box = svg.node().getBoundingClientRect();
    if (!box.width || !box.height || baseLayer.selectAll("path").empty()) {
      return;
    }
    svg.attr("viewBox", `0 0 ${box.width} ${box.height}`);
    markScale = Math.min(1, Math.max(0.6, box.width / FULL_SIZE_WIDTH));
    svg.node().parentNode.style.setProperty("--mark-scale", markScale);
    // Open on the lower 48; Alaska, Hawaii and the rest of the continent are a zoom-out or pan away.
    const frame = { type: "MultiPoint", coordinates: [[-125, 24], [-66, 24], [-125, 50], [-66, 50]] };
    projection.fitExtent([[24, 24], [box.width - 24, box.height - 24]], frame);
    zoom.translateExtent([[-box.width * 1.5, -box.height * 1.5], [box.width * 2, box.height * 2]]);
    baseLayer.selectAll("path").attr("d", path);
    onLayout();
  }

  return {
    projection,
    /** How much to shrink marks on a narrow map, from 0.6 to 1. Set by layout. */
    get markScale() {
      return markScale;
    },
    /** A new group above the base map and any earlier layers, for the view's own marks. */
    layer: () => root.append("g"),
    /** Draws the base map once; the view lays out after this resolves. */
    load() {
      drawn ??= draw();
      return drawn;
    },
    layout,
    /** Centers the map on a point that layout has given x and y, zooming in if needed. */
    flyTo(point) {
      const box = svg.node().getBoundingClientRect();
      const scale = Math.max(zoomScale, 4);
      const transform = d3.zoomIdentity.translate(box.width / 2 - point.x * scale, box.height / 2 - point.y * scale).scale(scale);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      (reduce ? svg : svg.transition().duration(650)).call(zoom.transform, transform);
    },
    showTooltip(event, html) {
      // A tap selects the mark, and no pointer leaves afterward to hide a tooltip again.
      if (event.pointerType === "touch") {
        return;
      }
      tooltip.innerHTML = html;
      tooltip.hidden = false;
      const wrap = svg.node().getBoundingClientRect();
      tooltip.style.left = Math.min(event.clientX - wrap.left + 14, wrap.width - tooltip.offsetWidth - 8) + "px";
      tooltip.style.top = Math.max(8, event.clientY - wrap.top - tooltip.offsetHeight - 10) + "px";
    },
    hideTooltip() {
      tooltip.hidden = true;
    },
  };
}

export { loadShapes, create };
