export interface ChartPngExportOptions {
  filename: string;
  title?: string;
  isDark?: boolean;
}

function sanitizeFilename(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'chart-report'
  );
}

export async function downloadChartAsPng(
  container: HTMLElement | null,
  options: ChartPngExportOptions
): Promise<boolean> {
  if (!container || typeof document === 'undefined') return false;

  const svgs = Array.from(container.querySelectorAll('svg'));
  const targetSvg =
    svgs.find((s) => s.classList.contains('recharts-surface')) ||
    svgs.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    })[0];

  if (!targetSvg) return false;

  const rect = targetSvg.getBoundingClientRect();
  const svgWidth = Math.max(320, Math.round(rect.width || Number(targetSvg.getAttribute('width')) || 640));
  const svgHeight = Math.max(180, Math.round(rect.height || Number(targetSvg.getAttribute('height')) || 320));

  const cloned = targetSvg.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  cloned.setAttribute('width', String(svgWidth));
  cloned.setAttribute('height', String(svgHeight));
  if (!cloned.getAttribute('viewBox')) {
    cloned.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
  }

  // Inline key typography styles so exported SVG text renders identically
  cloned.querySelectorAll('text, tspan').forEach((node) => {
    const el = node as SVGTextContentElement;
    if (!el.style.fontFamily) {
      el.style.fontFamily = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    }
  });

  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(cloned);
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;

  const legendItems = Array.from(container.querySelectorAll('.recharts-legend-item')).map((item) => {
    const icon = item.querySelector('.recharts-surface, path, rect, span');
    const fill =
      (item.querySelector('path, rect') as SVGElement | null)?.getAttribute('fill') ||
      (icon as HTMLElement | null)?.style?.backgroundColor ||
      '#3B82F6';
    const text = (item.textContent || '').trim();
    return { text, fill };
  }).filter((l) => l.text);

  const scale = 2;
  const padX = 28;
  const headerH = options.title ? 54 : 20;
  const legendH = legendItems.length > 0 ? 34 : 16;
  const canvasW = svgWidth + padX * 2;
  const canvasH = svgHeight + headerH + legendH;

  return new Promise<boolean>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvasW * scale;
        canvas.height = canvasH * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(false);
          return;
        }
        ctx.scale(scale, scale);

        const bg = options.isDark ? '#0F172A' : '#FFFFFF';
        const fg = options.isDark ? '#F8FAFC' : '#0F172A';
        const muted = options.isDark ? '#94A3B8' : '#64748B';

        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, canvasW, canvasH);

        if (options.title) {
          ctx.fillStyle = fg;
          ctx.font = '700 15px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          ctx.fillText(options.title, padX, 28);
          ctx.fillStyle = muted;
          ctx.font = '500 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          ctx.fillText(`CareLine HMS · Exported ${new Date().toLocaleString()}`, padX, 44);
        }

        ctx.drawImage(img, padX, headerH, svgWidth, svgHeight);

        if (legendItems.length > 0) {
          let cursorX = padX;
          const legendY = headerH + svgHeight + 18;
          ctx.font = '600 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          for (const item of legendItems) {
            const textW = ctx.measureText(item.text).width;
            if (cursorX + 18 + textW > canvasW - padX) break;
            ctx.fillStyle = item.fill || '#3B82F6';
            ctx.beginPath();
            ctx.arc(cursorX + 5, legendY - 4, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = muted;
            ctx.fillText(item.text, cursorX + 14, legendY);
            cursorX += 26 + textW;
          }
        }

        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `${sanitizeFilename(options.filename)}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        resolve(true);
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => resolve(false);
    img.src = svgDataUrl;
  });
}
