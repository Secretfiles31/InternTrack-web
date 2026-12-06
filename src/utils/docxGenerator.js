import { getNormalizedDeptCode } from '../constants/departments';

export function getDepartmentLogoPath(department) {
  const code = getNormalizedDeptCode(department);
  if (code === 'BSHM') return '/hm.png';
  if (code === 'BSCRIM') return '/crim.png';
  if (code === 'BSAB') return '/agri.png';
  return '/ccs.png';
}

export function measureTextWidthTwips(text, fontSpec = 'bold 14px Arial') {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = fontSpec;
      const px = ctx.measureText(text).width;
      // 1px = 15 twips at 96dpi
      return Math.max(900, Math.round(px * 15) + 40);
    }
  } catch {
    // Fallback below
  }
  return Math.max(1000, Math.round(String(text || '').length * 105) + 40);
}

async function measureImageDimensions(blob) {
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      const dims = { width: bitmap.width || 200, height: bitmap.height || 80 };
      bitmap.close?.();
      return dims;
    }
  } catch {
    // Fallback to DOM Image measurement below
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth || 200, height: img.naturalHeight || 80 };
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: 200, height: 80 });
    };
    img.src = objectUrl;
  });
}

async function trimTransparentBlob(blob) {
  try {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });

      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return blob;

      const src = document.createElement('canvas');
      src.width = w;
      src.height = h;
      const sctx = src.getContext('2d', { willReadFrequently: true });
      sctx.drawImage(img, 0, 0);
      const { data } = sctx.getImageData(0, 0, w, h);

      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;

      for (let y = 0; y < h; y += 1) {
        const row = y * w * 4;
        let rowInk = 0;
        let rowMinX = w;
        let rowMaxX = -1;
        for (let x = 0; x < w; x += 1) {
          if (data[row + x * 4 + 3] > 20) {
            rowInk += 1;
            if (x < rowMinX) rowMinX = x;
            if (x > rowMaxX) rowMaxX = x;
          }
        }
        // Ignore isolated 1-2px stray specks so bottom crop hugs actual strokes
        if (rowInk >= 3) {
          if (rowMinX < minX) minX = rowMinX;
          if (rowMaxX > maxX) maxX = rowMaxX;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }

      if (maxX < minX || maxY < minY) return blob;

      const padX = 2;
      const padTop = 2;
      const padBottom = 0;
      const cropW = maxX - minX + 1;
      const cropH = maxY - minY + 1;

      const out = document.createElement('canvas');
      out.width = cropW + padX * 2;
      out.height = cropH + padTop + padBottom;
      const octx = out.getContext('2d');
      octx.drawImage(src, minX, minY, cropW, cropH, padX, padTop, cropW, cropH);

      const trimmedBlob = await new Promise((resolve) => out.toBlob(resolve, 'image/png'));
      return trimmedBlob || blob;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return blob;
  }
}

export async function fetchImageAsset(url, maxWidth = 140, maxHeight = 46, options = {}) {
  if (!url) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const rawBlob = await response.blob();
    const blob = options.trimTransparent ? await trimTransparentBlob(rawBlob) : rawBlob;
    const buffer = new Uint8Array(await blob.arrayBuffer());
    const { width: natW, height: natH } = await measureImageDimensions(blob);

    const scale = Math.min(maxWidth / (natW || 1), maxHeight / (natH || 1), 1);
    const width = Math.max(18, Math.round(natW * scale));
    const height = Math.max(14, Math.round(natH * scale));

    const mime = (blob.type || '').toLowerCase();
    let type = 'png';
    if (!options.trimTransparent && (mime.includes('jpeg') || mime.includes('jpg') || url.toLowerCase().endsWith('.jpg') || url.toLowerCase().endsWith('.jpeg'))) {
      type = 'jpg';
    } else if (mime.includes('gif')) {
      type = 'gif';
    } else if (mime.includes('bmp')) {
      type = 'bmp';
    }

    return { data: buffer, type, width, height };
  } catch {
    return null;
  }
}

/**
 * Parses stored journal blob text (JSON or legacy HTML) into structured report fields.
 */
export function parseJournalContent(text, fallback = {}) {
  const reportData = {
    weekNumber: fallback.weekNumber || '',
    inclusiveDates: fallback.inclusiveDates || '',
    activities: '',
    learnings: '',
    firstName: fallback.firstName || '',
    lastName: fallback.lastName || '',
    department: fallback.department || '',
    approvalStatus: fallback.approvalStatus || 'pending',
    supervisorName: fallback.supervisorName || '',
    supervisorEsignUrl: fallback.supervisorEsignUrl || '',
  };

  if (fallback.fileName?.endsWith('.json')) {
    try {
      const parsed = JSON.parse(text);
      return {
        ...reportData,
        ...parsed,
        department: fallback.department || parsed.department || '',
        approvalStatus: fallback.approvalStatus || parsed.approvalStatus || 'pending',
        supervisorName: fallback.supervisorName || parsed.supervisorName || '',
        supervisorEsignUrl: fallback.supervisorEsignUrl || parsed.supervisorEsignUrl || '',
      };
    } catch {
      return { ...reportData, activities: text };
    }
  }

  const parser = new DOMParser();
  const docParser = parser.parseFromString(text, 'text/html');
  const headings = docParser.querySelectorAll('h3');
  headings.forEach((h) => {
    const nextEl = h.nextElementSibling;
    if (!nextEl || nextEl.tagName !== 'P') return;
    if (h.textContent.includes('Activities')) {
      reportData.activities = nextEl.textContent.trim();
    }
    if (h.textContent.includes('Learning Experience')) {
      reportData.learnings = nextEl.textContent.trim();
    }
  });

  return reportData;
}

/**
 * Dynamically loads `docx` only when generating or downloading a report
 * so the main application bundle stays small.
 */
export async function buildWeeklyReportDocxBlob(reportData) {
  const {
    Document,
    Packer,
    Paragraph,
    TextRun,
    AlignmentType,
    ImageRun,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
    VerticalAlign,
    TableLayoutType,
    UnderlineType,
  } = await import('docx');

  const DOC_FONT = 'Arial';
  const isApproved = reportData.approvalStatus === 'approved';
  const studentFullName = `${reportData.firstName || ''} ${reportData.lastName || ''}`
    .trim()
    .toUpperCase() || 'STUDENT INTERN';
  const supervisorFullName = (reportData.supervisorName || '').trim().toUpperCase();

  const [cpsuLogo, deptLogo, esignAsset] = await Promise.all([
    fetchImageAsset('/Central_Philippines_State_University_Logo.jpg', 58, 58),
    fetchImageAsset(getDepartmentLogoPath(reportData.department), 58, 58),
    isApproved && reportData.supervisorEsignUrl
      ? fetchImageAsset(reportData.supervisorEsignUrl, 130, 34, { trimTransparent: true })
      : Promise.resolve(null),
  ]);

  const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const noTableBorders = {
    top: noBorder,
    bottom: noBorder,
    left: noBorder,
    right: noBorder,
    insideHorizontal: noBorder,
    insideVertical: noBorder,
  };
  const noCellBorders = {
    top: noBorder,
    bottom: noBorder,
    left: noBorder,
    right: noBorder,
  };
  const zeroCellMargin = { top: 0, bottom: 0, left: 0, right: 0 };

  // Centered compact CPSU letterhead so logos hug the university title block
  const cpsuHeaderTable = new Table({
    width: { size: 70, type: WidthType.PERCENTAGE },
    alignment: AlignmentType.CENTER,
    layout: TableLayoutType.FIXED,
    borders: noTableBorders,
    margins: zeroCellMargin,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 16, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: cpsuLogo
                  ? [
                      new ImageRun({
                        type: cpsuLogo.type,
                        data: cpsuLogo.data,
                        transformation: { width: cpsuLogo.width, height: cpsuLogo.height },
                      }),
                    ]
                  : [],
              }),
            ],
          }),
          new TableCell({
            width: { size: 68, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 10 },
                children: [new TextRun({ text: 'Republic of the Philippines', size: 19, font: DOC_FONT })],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 10 },
                children: [
                  new TextRun({
                    text: 'CENTRAL PHILIPPINES STATE UNIVERSITY',
                    bold: true,
                    size: 21,
                    color: '4D9434',
                    font: DOC_FONT,
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 10 },
                children: [new TextRun({ text: 'San Carlos Campus', size: 19, font: DOC_FONT })],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0 },
                children: [new TextRun({ text: 'San Carlos City, Negros Occidental', size: 19, font: DOC_FONT })],
              }),
            ],
          }),
          new TableCell({
            width: { size: 16, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                children: deptLogo
                  ? [
                      new ImageRun({
                        type: deptLogo.type,
                        data: deptLogo.data,
                        transformation: { width: deptLogo.width, height: deptLogo.height },
                      }),
                    ]
                  : [],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const createParagraphs = (textStr) => {
    if (!textStr || !textStr.trim()) {
      return [new Paragraph({ text: '' })];
    }
    return textStr
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map(
        (line) =>
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            indent: { firstLine: 720 },
            spacing: { after: 120, line: 276 },
            children: [new TextRun({ text: line, size: 22, font: DOC_FONT })],
          })
      );
  };

  // Exact text-measured width so studentFullName starts flush under "Prepared by:"
  // and "Signature" sits dead-center directly beneath the name
  const preparedBoxWidth = measureTextWidthTwips(studentFullName, 'bold 14px Arial');
  const preparedByNameBlock = new Table({
    width: { size: preparedBoxWidth, type: WidthType.DXA },
    alignment: AlignmentType.LEFT,
    layout: TableLayoutType.FIXED,
    borders: noTableBorders,
    margins: zeroCellMargin,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: preparedBoxWidth, type: WidthType.DXA },
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 30 },
                children: [
                  new TextRun({
                    text: studentFullName,
                    bold: true,
                    size: 21,
                    font: DOC_FONT,
                    underline: { type: UnderlineType.SINGLE },
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0 },
                children: [new TextRun({ text: 'Signature', size: 21, font: DOC_FONT })],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  // 2-row Noted block right-aligned on the page matching CPSU reference:
  // Row 1: "Noted:" on left | centered [e-sig + Supervisor Name] right beside it
  // Row 2: "Name & Signature of Company’s Coordinator" on a single line flush under "Noted:"
  const coordCaptionText = 'Name & Signature of Company’s Coordinator';
  const totalCoordWidth = Math.min(5000, measureTextWidthTwips(coordCaptionText, '14px Arial') + 260);
  const coordColLeftWidth = 720;
  const coordColRightWidth = totalCoordWidth - coordColLeftWidth;
  const coordRightCellChildren = [];

  if (isApproved && esignAsset) {
    coordRightCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 0 },
        children: [
          new ImageRun({
            type: esignAsset.type,
            data: esignAsset.data,
            transformation: { width: esignAsset.width, height: esignAsset.height },
          }),
        ],
      })
    );
  }

  coordRightCellChildren.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: isApproved && esignAsset ? 0 : 220, after: 20 },
      children: [
        new TextRun({
          text: isApproved && supervisorFullName ? supervisorFullName : '____________________________',
          bold: true,
          size: 21,
          font: DOC_FONT,
          underline: isApproved && supervisorFullName ? { type: UnderlineType.SINGLE } : undefined,
        }),
      ],
    })
  );

  const coordSignatureTable = new Table({
    width: { size: totalCoordWidth, type: WidthType.DXA },
    alignment: AlignmentType.RIGHT,
    layout: TableLayoutType.FIXED,
    borders: noTableBorders,
    margins: zeroCellMargin,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: coordColLeftWidth, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 120, after: 0 },
                children: [new TextRun({ text: 'Noted:', size: 21, font: DOC_FONT })],
              }),
            ],
          }),
          new TableCell({
            width: { size: coordColRightWidth, type: WidthType.DXA },
            verticalAlign: VerticalAlign.BOTTOM,
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: coordRightCellChildren,
          }),
        ],
      }),
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 2,
            width: { size: totalCoordWidth, type: WidthType.DXA },
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 10, after: 0 },
                children: [
                  new TextRun({
                    text: coordCaptionText,
                    size: 21,
                    font: DOC_FONT,
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  // Compact aligned colon header matching Student’s Name :  Name / Week # :  1  Inclusive Dates: ...
  const studentInfoTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: noTableBorders,
    margins: zeroCellMargin,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 18, type: WidthType.PERCENTAGE },
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                spacing: { before: 0, after: 60 },
                children: [new TextRun({ text: 'Student’s Name', bold: true, size: 22, font: DOC_FONT })],
              }),
            ],
          }),
          new TableCell({
            width: { size: 82, type: WidthType.PERCENTAGE },
            columnSpan: 2,
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                spacing: { before: 0, after: 60 },
                children: [
                  new TextRun({ text: ':  ', bold: true, size: 22, font: DOC_FONT }),
                  new TextRun({ text: `${reportData.firstName || ''} ${reportData.lastName || ''}`.trim(), size: 22, font: DOC_FONT }),
                ],
              }),
            ],
          }),
        ],
      }),
      new TableRow({
        children: [
          new TableCell({
            width: { size: 18, type: WidthType.PERCENTAGE },
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                spacing: { before: 0, after: 0 },
                children: [new TextRun({ text: 'Week #', bold: true, size: 22, font: DOC_FONT })],
              }),
            ],
          }),
          new TableCell({
            width: { size: 26, type: WidthType.PERCENTAGE },
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                spacing: { before: 0, after: 0 },
                children: [
                  new TextRun({ text: ':  ', bold: true, size: 22, font: DOC_FONT }),
                  new TextRun({ text: `${reportData.weekNumber || ''}`, size: 22, font: DOC_FONT }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 56, type: WidthType.PERCENTAGE },
            borders: noCellBorders,
            margins: zeroCellMargin,
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: 0 },
                children: [
                  new TextRun({ text: 'Inclusive Dates: ', bold: true, size: 22, font: DOC_FONT }),
                  new TextRun({ text: `${reportData.inclusiveDates || ''}`, size: 22, font: DOC_FONT }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const doc = new Document({
    creator: 'InternTrack',
    title: `Weekly Report - Week ${reportData.weekNumber}`,
    styles: {
      default: {
        document: { run: { font: DOC_FONT, size: 22 } },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840 },
            margin: { top: 820, bottom: 820, left: 1080, right: 1080 },
          },
        },
        children: [
          cpsuHeaderTable,
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 200, after: 220 },
            children: [
              new TextRun({
                text: 'WEEKLY PROGRESS REPORT',
                bold: true,
                size: 25,
                color: '111827',
                font: DOC_FONT,
              }),
            ],
          }),
          studentInfoTable,
          new Paragraph({
            spacing: { before: 180, after: 100 },
            children: [new TextRun({ text: 'Activities:', bold: true, size: 22, font: DOC_FONT })],
          }),
          ...createParagraphs(reportData.activities),
          new Paragraph({
            spacing: { before: 180, after: 100 },
            children: [new TextRun({ text: 'Learning Experience:', bold: true, size: 22, font: DOC_FONT })],
          }),
          ...createParagraphs(reportData.learnings),
          new Paragraph({
            spacing: { before: 300, after: 220 },
            children: [new TextRun({ text: 'Prepared by:', size: 21, font: DOC_FONT })],
          }),
          preparedByNameBlock,
          new Paragraph({ spacing: { before: 120, after: 0 }, children: [] }),
          coordSignatureTable,
        ],
      },
    ],
  });

  return Packer.toBlob(doc);
}

/**
 * Triggers browser download of a Blob as a file.
 */
export function triggerBlobDownload(blob, fileName) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

/**
 * Computes default preview zoom: 100% on desktop (>= 768px), auto-fit page width on mobile.
 */
export function getDefaultDocxPreviewZoom() {
  if (typeof window === 'undefined') return 100;
  if (window.innerWidth < 768) {
    return Math.max(35, Math.min(90, Math.floor(((window.innerWidth - 20) / 816) * 100)));
  }
  return 100;
}

/**
 * Dynamically loads `docx-preview` to render a .docx Blob inside a container element.
 */
export async function renderDocxPreview(blob, containerEl) {
  const { renderAsync } = await import('docx-preview');
  containerEl.innerHTML = '';
  await renderAsync(blob, containerEl, undefined, {
    className: 'docx',
    inWrapper: true,
    ignoreWidth: false,
    ignoreHeight: false,
    renderHeaders: true,
    renderFooters: true,
  });
}
