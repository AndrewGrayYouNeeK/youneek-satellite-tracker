import React, { useEffect, useRef } from 'react';

// Flat equirectangular 2D map on a single canvas: one draw call per frame
// for every entity, so thousands of markers stay cheap. Land outlines come
// from the same Natural Earth GeoJSON the globe uses; if that fetch fails
// the graticule and real entity positions are still shown.
export default function Map2D({ markers = [], onEntityClick, focusEntity = null, viewResetToken = 0 }) {
  const canvasRef = useRef(null);
  const viewRef = useRef({ scale: 1, offsetX: 0, offsetY: 0 });
  const markersRef = useRef(markers);
  markersRef.current = markers;
  const landRef = useRef(null);
  const resetSeenRef = useRef(viewResetToken);

  useEffect(() => {
    let cancelled = false;
    fetch('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson')
      .then((r) => r.json())
      .then((geojson) => { if (!cancelled) landRef.current = geojson; })
      .catch(() => { landRef.current = null; });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (resetSeenRef.current === viewResetToken) return;
    resetSeenRef.current = viewResetToken;
    viewRef.current = { scale: 1, offsetX: 0, offsetY: 0 };
  }, [viewResetToken]);

  useEffect(() => {
    if (!focusEntity || focusEntity.lat == null) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const view = viewRef.current;
    view.scale = Math.max(view.scale, 2.2);
    view.offsetX = -focusEntity.lng * view.scale;
    view.offsetY = focusEntity.lat * view.scale;
  }, [focusEntity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    let raf = 0;
    let drag = null;

    const project = (lat, lng, width, height) => {
      const view = viewRef.current;
      const baseX = ((lng + 180) / 360) * width;
      const baseY = ((90 - lat) / 180) * height;
      const cx = width / 2;
      const cy = height / 2;
      return [
        cx + (baseX - cx) * view.scale + view.offsetX * (width / 360),
        cy + (baseY - cy) * view.scale + view.offsetY * (height / 180),
      ];
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#04070d';
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = 'rgba(34, 120, 180, 0.22)';
      ctx.lineWidth = 1;
      for (let lng = -180; lng <= 180; lng += 30) {
        const [x] = project(0, lng, width, height);
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
      }
      for (let lat = -60; lat <= 60; lat += 30) {
        const [, y] = project(lat, 0, width, height);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
      }

      if (landRef.current?.features) {
        ctx.strokeStyle = 'rgba(42, 114, 181, 0.85)';
        ctx.fillStyle = 'rgba(14, 37, 64, 0.65)';
        for (const feature of landRef.current.features) {
          const geom = feature.geometry;
          if (!geom) continue;
          const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
          for (const poly of polys) {
            for (const ring of poly || []) {
              ctx.beginPath();
              (ring || []).forEach(([lng, lat], i) => {
                const [x, y] = project(lat, lng, width, height);
                if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
              });
              ctx.closePath(); ctx.fill(); ctx.stroke();
            }
          }
        }
      }

      for (const marker of markersRef.current) {
        if (marker.lat == null || marker.lng == null) continue;
        const [x, y] = project(marker.lat, marker.lng, width, height);
        if (x < -8 || x > width + 8 || y < -8 || y > height + 8) continue;
        ctx.fillStyle = marker.color || '#22d3ee';
        ctx.beginPath();
        ctx.arc(x, y, marker.radius || 2, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    raf = requestAnimationFrame(draw);

    const onPointerDown = (event) => { drag = { x: event.clientX, y: event.clientY, moved: false }; };
    const onPointerMove = (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      viewRef.current.offsetX += (dx / canvas.clientWidth) * 360;
      viewRef.current.offsetY -= (dy / canvas.clientHeight) * 180;
      drag.x = event.clientX;
      drag.y = event.clientY;
    };
    const onPointerUp = (event) => {
      const wasDrag = drag?.moved;
      drag = null;
      if (wasDrag || !onEntityClick) return;
      const rect = canvas.getBoundingClientRect();
      let best = null;
      let bestDist = 14;
      for (const marker of markersRef.current) {
        const [x, y] = project(marker.lat, marker.lng, rect.width, rect.height);
        const dist = Math.hypot(x - (event.clientX - rect.left), y - (event.clientY - rect.top));
        if (dist < bestDist) { bestDist = dist; best = marker; }
      }
      onEntityClick(best ? best.entity : null);
    };
    const onWheel = (event) => {
      event.preventDefault();
      const view = viewRef.current;
      view.scale = Math.min(24, Math.max(1, view.scale * (event.deltaY < 0 ? 1.15 : 0.87)));
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [onEntityClick]);

  return <canvas ref={canvasRef} className="h-full w-full cursor-grab active:cursor-grabbing" style={{ touchAction: 'none' }} aria-label="2D map of tracked entities" />;
}
