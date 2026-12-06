import {
  PERFORMANCE_CRITERIA_SECTIONS,
  PERFORMANCE_RATING_SCALE,
  computePerformanceSummary,
} from '../constants/performanceCriteria';
import {
  fetchImageAsset,
  getDepartmentLogoPath,
} from './docxGenerator';

const DOC_FONT = 'Arial';
const PAGE_CONTENT_WIDTH_TWIPS = 10440; // Letter (12240) - left/right margins (900 * 2)

function measureInlineLabelTwips(text, fontSpec = '12.5px Arial') {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = fontSpec;
      const px = ctx.measureText(text).width;
      return Math.max(220, Math.round(px * 15) + 45);
    }
  } catch {
    // Fallback below
  }
  return Math.max(220, Math.round(String(text || '').length * 92) + 45);
}

/**
 * Wraps paragraph text into individual visual lines so each line fits on a
 * single ruled row in Word / docx-preview.
 */
function wrapTextForRuledLines(text, firstLineMaxPx, restLinesMaxPx, fontSpec = '13px Arial') {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!clean) return [];

  let measurePx;
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = fontSpec;
      measurePx = (str) => ctx.measureText(str).width;
    }
  } catch {
    // Fallback below
  }
  if (!measurePx) {
    measurePx = (str) => str.length * 7;
  }

  const lines = [];
  const paragraphs = clean.split('\n');

  paragraphs.forEach((para) => {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return;

    let current = '';
    words.forEach((word) => {
      const limit = lines.length === 0 ? firstLineMaxPx : restLinesMaxPx;
      const candidate = current ? `${current} ${word}` : word;
      if (measurePx(candidate) <= limit || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    });
    if (current) {
      lines.push(current);
    }
  });

  return lines;
}

/**
 * Builds the exact 3-page CPSU OJT Performance Rating Report + Feedback Form .docx Blob:
 * - Page 1: Letterhead, Title, Trainee/Company lined fields, Direction, Scale Table, Work Habits (1-7) & Work Skills (1-2)
 * - Page 2: Letterhead, Work Skills (3-6), Social Skills (1-7), Overall Rating, Notes, Comments/Suggestions (4 ruled lines), Rater Signature
 * - Page 3: Letterhead, FEEDBACK FORM (STUDENT TRAINEES/INTERNS), 4 lined fields, Strengths/Needs Improvement/Recommendations (5 ruled lines each), Rater Signature
 */
export async function buildPerformanceRatingDocxBlob(record) {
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
    ShadingType,
  } = await import('docx');

  const [cpsuLogo, deptLogo, raterEsignAsset] = await Promise.all([
    fetchImageAsset('/Central_Philippines_State_University_Logo.jpg', 50, 50),
    fetchImageAsset(getDepartmentLogoPath(record.course), 50, 50),
    record.rater_esign_url
      ? fetchImageAsset(record.rater_esign_url, 126, 32, { trimTransparent: true })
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
  const thinBlackBorder = { style: BorderStyle.SINGLE, size: 6, color: '111827' };
  const gridTableBorders = {
    top: thinBlackBorder,
    bottom: thinBlackBorder,
    left: thinBlackBorder,
    right: thinBlackBorder,
    insideHorizontal: thinBlackBorder,
    insideVertical: thinBlackBorder,
  };
  const gridCellBorders = {
    top: thinBlackBorder,
    bottom: thinBlackBorder,
    left: thinBlackBorder,
    right: thinBlackBorder,
  };
  const bottomRuleCellBorders = {
    top: noBorder,
    left: noBorder,
    right: noBorder,
    bottom: thinBlackBorder,
  };
  const zeroCellMargin = { top: 0, bottom: 0, left: 0, right: 0 };
  const scaleCellMargin = { top: 28, bottom: 28, left: 75, right: 75 };
  const criteriaCellMargin = { top: 32, bottom: 32, left: 80, right: 80 };
  const ratingBoxMargin = { top: 32, bottom: 32, left: 30, right: 30 };

  const buildLetterheadTable = () =>
    new Table({
      width: { size: 78, type: WidthType.PERCENTAGE },
      alignment: AlignmentType.CENTER,
      layout: TableLayoutType.FIXED,
      borders: noTableBorders,
      margins: zeroCellMargin,
      rows: [
        new TableRow({
          cantSplit: true,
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
                  spacing: { before: 0, after: 8 },
                  children: [new TextRun({ text: 'Republic of the Philippines', size: 18, font: DOC_FONT })],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 8 },
                  children: [
                    new TextRun({
                      text: 'CENTRAL PHILIPPINES STATE UNIVERSITY',
                      bold: true,
                      size: 20,
                      color: '4D9434',
                      font: DOC_FONT,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0 },
                  children: [new TextRun({ text: 'San Carlos City, Negros Occidental', size: 18, font: DOC_FONT })],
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

  const makeTinySpacer = (heightTwips = 70) =>
    new Paragraph({
      spacing: { before: 0, after: 0, line: heightTwips, lineRule: 'exact' },
      children: [new TextRun({ text: '\u00A0', size: 2, font: DOC_FONT })],
    });

  /**
   * Builds a 1-row borderless table where each field label sits cleanly on the left
   * and its value cell has a full-width continuous bottom rule line all the way across.
   */
  const buildFullLineFieldRow = (parts, { boldLabels = false, afterSpacing = 55 } = {}) => {
    const fontSpec = `${boldLabels ? 'bold ' : ''}12.5px Arial`;
    const labelWidths = parts.map((p) => {
      const measured = measureInlineLabelTwips(p.label, fontSpec);
      return Math.min(4400, measured + (parts.length > 1 ? 60 : 20));
    });
    const totalLabelWidth = labelWidths.reduce((s, w) => s + w, 0);
    const remainingWidth = Math.max(1200, PAGE_CONTENT_WIDTH_TWIPS - totalLabelWidth);
    const totalFlex = parts.reduce((s, p) => s + (p.flex || 1), 0);

    const cells = [];
    let allocatedValueWidth = 0;

    parts.forEach((part, idx) => {
      const labelW = labelWidths[idx];
      const isLast = idx === parts.length - 1;
      const valW = isLast
        ? remainingWidth - allocatedValueWidth
        : Math.round((remainingWidth * (part.flex || 1)) / totalFlex);
      allocatedValueWidth += valW;

      cells.push(
        new TableCell({
          width: { size: labelW, type: WidthType.DXA },
          verticalAlign: VerticalAlign.BOTTOM,
          borders: noCellBorders,
          margins: { top: 20, bottom: 15, left: idx === 0 ? 0 : 80, right: 35 },
          children: [
            new Paragraph({
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: part.label,
                  bold: boldLabels,
                  size: 18,
                  font: DOC_FONT,
                }),
              ],
            }),
          ],
        })
      );

      const valText = (part.value || '').trim();
      cells.push(
        new TableCell({
          width: { size: Math.max(400, valW), type: WidthType.DXA },
          verticalAlign: VerticalAlign.BOTTOM,
          borders: bottomRuleCellBorders,
          margins: { top: 20, bottom: 15, left: 50, right: 50 },
          children: [
            new Paragraph({
              spacing: { before: 0, after: 0 },
                children: [
                  new TextRun({
                    text: valText || '\u00A0',
                    size: 18,
                    font: DOC_FONT,
                  }),
                ],
            }),
          ],
        })
      );
    });

    const table = new Table({
      width: { size: PAGE_CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      borders: noTableBorders,
      margins: zeroCellMargin,
      rows: [new TableRow({ cantSplit: true, children: cells })],
    });

    return afterSpacing > 0 ? [table, makeTinySpacer(afterSpacing)] : [table];
  };

  /**
   * Builds a multi-line full-width ruled section (e.g. 4 lines for Comments/Suggestions,
   * 5 lines each for Strengths / Needs Improvement / Recommendations).
   * Always draws at least `minLines` continuous horizontal lines across the page,
   * even when the entered text is a single short sentence or empty.
   */
  const buildRuledSection = ({
    heading,
    inlineHeading = false,
    bodyText = '',
    minLines = 5,
    afterSpacing = 120,
  }) => {
    const inlineLabelWidth = inlineHeading
      ? Math.min(3000, measureInlineLabelTwips(heading, '12.5px Arial') + 40)
      : 0;
    const firstLineMaxPx = inlineHeading ? 470 : 665;
    const restLinesMaxPx = 665;

    const wrappedLines = wrapTextForRuledLines(bodyText, firstLineMaxPx, restLinesMaxPx, '12.5px Arial');
    const totalRows = Math.max(minLines, wrappedLines.length);

    const rows = [];
    for (let i = 0; i < totalRows; i += 1) {
      const lineText = wrappedLines[i] || '\u00A0';

      if (inlineHeading && i === 0) {
        rows.push(
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: inlineLabelWidth, type: WidthType.DXA },
                verticalAlign: VerticalAlign.BOTTOM,
                borders: noCellBorders,
                margins: { top: 60, bottom: 25, left: 0, right: 40 },
                children: [
                  new Paragraph({
                    spacing: { before: 0, after: 0 },
                    children: [new TextRun({ text: heading, size: 18, font: DOC_FONT })],
                  }),
                ],
              }),
              new TableCell({
                width: { size: PAGE_CONTENT_WIDTH_TWIPS - inlineLabelWidth, type: WidthType.DXA },
                verticalAlign: VerticalAlign.BOTTOM,
                borders: bottomRuleCellBorders,
                margins: { top: 60, bottom: 25, left: 50, right: 50 },
                children: [
                  new Paragraph({
                    spacing: { before: 0, after: 0 },
                    children: [new TextRun({ text: lineText, size: 18, font: DOC_FONT })],
                  }),
                ],
              }),
            ],
          })
        );
      } else {
        rows.push(
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                columnSpan: inlineHeading ? 2 : 1,
                width: { size: PAGE_CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
                verticalAlign: VerticalAlign.BOTTOM,
                borders: bottomRuleCellBorders,
                margins: { top: 75, bottom: 25, left: 20, right: 20 },
                children: [
                  new Paragraph({
                    spacing: { before: 0, after: 0 },
                    children: [new TextRun({ text: lineText, size: 18, font: DOC_FONT })],
                  }),
                ],
              }),
            ],
          })
        );
      }
    }

    const elements = [];
    if (!inlineHeading) {
      elements.push(
        new Paragraph({
          spacing: { before: 80, after: 40 },
          children: [new TextRun({ text: heading, bold: true, size: 18, font: DOC_FONT })],
        })
      );
    }

    elements.push(
      new Table({
        width: { size: PAGE_CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        borders: noTableBorders,
        margins: zeroCellMargin,
        rows,
      })
    );

    if (afterSpacing > 0) {
      elements.push(makeTinySpacer(afterSpacing));
    }

    return elements;
  };

  const buildRaterSignatureTable = () => {
    const raterNameUpper = (record.rater_name || '').trim().toUpperCase();
    const raterPosition = (record.rater_position || 'Company Supervisor').trim();
    const sigBoxWidth = 3850;

    const raterNameCellChildren = [];
    if (raterEsignAsset) {
      raterNameCellChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0 },
          children: [
            new ImageRun({
              type: raterEsignAsset.type,
              data: raterEsignAsset.data,
              transformation: { width: raterEsignAsset.width, height: raterEsignAsset.height },
            }),
          ],
        })
      );
    }

    raterNameCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: raterEsignAsset ? 0 : 220, after: 10 },
        children: [
          new TextRun({
            text: raterNameUpper || '\u00A0',
            bold: Boolean(raterNameUpper),
            size: 18,
            font: DOC_FONT,
          }),
        ],
      })
    );

    return new Table({
      width: { size: sigBoxWidth, type: WidthType.DXA },
      alignment: AlignmentType.RIGHT,
      layout: TableLayoutType.FIXED,
      borders: noTableBorders,
      margins: zeroCellMargin,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: sigBoxWidth, type: WidthType.DXA },
              borders: bottomRuleCellBorders,
              margins: { top: 0, bottom: 10, left: 0, right: 0 },
              children: raterNameCellChildren,
            }),
          ],
        }),
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: sigBoxWidth, type: WidthType.DXA },
              borders: noCellBorders,
              margins: { top: 25, bottom: 0, left: 0, right: 0 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 140 },
                  children: [
                    new TextRun({
                      text: 'Signature of Rater over Printed Name',
                      size: 17,
                      font: DOC_FONT,
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: sigBoxWidth, type: WidthType.DXA },
              borders: bottomRuleCellBorders,
              margins: { top: 60, bottom: 20, left: 0, right: 0 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 15 },
                  children: [
                    new TextRun({
                      text: raterPosition || '\u00A0',
                      size: 18,
                      font: DOC_FONT,
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: sigBoxWidth, type: WidthType.DXA },
              borders: noCellBorders,
              margins: { top: 25, bottom: 0, left: 0, right: 0 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0 },
                  children: [
                    new TextRun({
                      text: 'Position/Designation',
                      size: 17,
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
  };

  // Shared helpers for Criteria table rows
  const criteriaColWidth = PAGE_CONTENT_WIDTH_TWIPS - 2300;
  const ratingColWidth = 460;

  const makeSectionHeaderRow = (title) =>
    new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          columnSpan: 6,
          width: { size: PAGE_CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
          borders: gridCellBorders,
          children: [
            new Paragraph({
              alignment: AlignmentType.LEFT,
              children: [new TextRun({ text: title, bold: true, size: 17, font: DOC_FONT })],
            }),
          ],
        }),
      ],
    });

  const makeCriterionRow = (item) => {
    const selected = record.ratings?.[item.id];
    const isNa = selected === 'NA';
    const numericRating = !isNa && Number.isInteger(Number(selected)) ? Number(selected) : null;

    return new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: criteriaColWidth, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          borders: gridCellBorders,
          children: [
            new Paragraph({
              alignment: AlignmentType.LEFT,
              children: [
                new TextRun({ text: `${item.number}. ${item.text}`, size: 17, font: DOC_FONT }),
                ...(isNa
                  ? [new TextRun({ text: '  (N/A)', bold: true, size: 15, color: '475569', font: DOC_FONT })]
                  : []),
              ],
            }),
          ],
        }),
        ...[1, 2, 3, 4, 5].map(
          (scoreOption) =>
            new TableCell({
              width: { size: ratingColWidth, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              borders: gridCellBorders,
              margins: ratingBoxMargin,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: numericRating === scoreOption
                    ? [new TextRun({ text: '✓', bold: true, size: 18, font: DOC_FONT })]
                    : [],
                }),
              ],
            })
        ),
      ],
    });
  };

  const makeTotalRow = (label, value, shaded = false) =>
    new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: criteriaColWidth, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          borders: gridCellBorders,
          shading: shaded ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' } : undefined,
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [new TextRun({ text: label, bold: true, size: 17, font: DOC_FONT })],
            }),
          ],
        }),
        new TableCell({
          columnSpan: 5,
          width: { size: 2300, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          borders: gridCellBorders,
          margins: ratingBoxMargin,
          shading: shaded ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' } : undefined,
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new TextRun({ text: value || '', bold: true, size: 17, font: DOC_FONT })],
            }),
          ],
        }),
      ],
    });

  // --- DATA & SUMMARY ---
  const summary = computePerformanceSummary(record.ratings || {});
  const workHabitsSec = PERFORMANCE_CRITERIA_SECTIONS[0];
  const workSkillsSec = PERFORMANCE_CRITERIA_SECTIONS[1];
  const socialSkillsSec = PERFORMANCE_CRITERIA_SECTIONS[2];

  // --- RATING SCALE TABLE (Page 1) ---
  const scaleColWidths = [850, 1850, PAGE_CONTENT_WIDTH_TWIPS - 2700];
  const scaleTable = new Table({
    width: { size: PAGE_CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    borders: gridTableBorders,
    margins: scaleCellMargin,
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: scaleColWidths[0], type: WidthType.DXA },
            borders: gridCellBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: 'Rating', bold: true, size: 16, font: DOC_FONT })],
              }),
            ],
          }),
          new TableCell({
            width: { size: scaleColWidths[1], type: WidthType.DXA },
            borders: gridCellBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                children: [new TextRun({ text: 'Descriptive Rating', bold: true, size: 16, font: DOC_FONT })],
              }),
            ],
          }),
          new TableCell({
            width: { size: scaleColWidths[2], type: WidthType.DXA },
            borders: gridCellBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: 'Description', bold: true, size: 16, font: DOC_FONT })],
              }),
            ],
          }),
        ],
      }),
      ...PERFORMANCE_RATING_SCALE.map(
        (row) =>
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: scaleColWidths[0], type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                borders: gridCellBorders,
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: String(row.rating), size: 15, font: DOC_FONT })],
                  }),
                ],
              }),
              new TableCell({
                width: { size: scaleColWidths[1], type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                borders: gridCellBorders,
                children: [
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: row.descriptive, italics: true, size: 15, font: DOC_FONT })],
                  }),
                ],
              }),
              new TableCell({
                width: { size: scaleColWidths[2], type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                borders: gridCellBorders,
                children: [
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: row.description, italics: true, size: 15, font: DOC_FONT })],
                  }),
                ],
              }),
            ],
          })
      ),
    ],
  });

  // --- PAGE 1 CRITERIA TABLE (Header + WORK HABITS 1-7 + Total + WORK SKILLS 1-2) ---
  const page1CriteriaTable = new Table({
    width: { size: PAGE_CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    borders: gridTableBorders,
    margins: criteriaCellMargin,
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: criteriaColWidth, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: gridCellBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: 'CRITERIA', bold: true, size: 18, font: DOC_FONT })],
              }),
            ],
          }),
          ...[1, 2, 3, 4, 5].map(
            (n) =>
              new TableCell({
                width: { size: ratingColWidth, type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                borders: gridCellBorders,
                margins: ratingBoxMargin,
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: String(n), bold: true, size: 18, font: DOC_FONT })],
                  }),
                ],
              })
          ),
        ],
      }),
      makeSectionHeaderRow(workHabitsSec.title),
      ...workHabitsSec.items.map(makeCriterionRow),
      makeTotalRow(workHabitsSec.totalLabel, summary.sections.work_habits.formatted),
      makeSectionHeaderRow(workSkillsSec.title),
      ...workSkillsSec.items.slice(0, 2).map(makeCriterionRow),
    ],
  });

  // --- PAGE 2 CRITERIA TABLE (WORK SKILLS 3-6 + Total + SOCIAL SKILLS 1-7 + Total + OVERALL) ---
  const overallDisplay = summary.formattedOverall
    ? `${summary.formattedOverall}${summary.descriptiveRating ? ` (${summary.descriptiveRating})` : ''}`
    : '';

  const page2CriteriaTable = new Table({
    width: { size: PAGE_CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    borders: gridTableBorders,
    margins: criteriaCellMargin,
    rows: [
      ...workSkillsSec.items.slice(2).map(makeCriterionRow),
      makeTotalRow(workSkillsSec.totalLabel, summary.sections.work_skills.formatted),
      makeSectionHeaderRow(socialSkillsSec.title),
      ...socialSkillsSec.items.map(makeCriterionRow),
      makeTotalRow(socialSkillsSec.totalLabel, summary.sections.social_skills.formatted),
      makeTotalRow('OVER-ALL TOTAL/AVERAGE RATING', overallDisplay, true),
    ],
  });

  const trainingPeriodStr =
    record.training_from || record.training_to
      ? `${record.training_from || ''} to ${record.training_to || ''}`.trim()
      : '';

  const pageMargin = { top: 540, bottom: 540, left: 900, right: 900 };
  const pageSize = { width: 12240, height: 15840 };

  const doc = new Document({
    creator: 'InternTrack',
    title: `OJT Performance Rating - ${record.student_name || 'Student'}`,
    styles: {
      default: {
        document: { run: { font: DOC_FONT, size: 18 } },
      },
    },
    sections: [
      // ==================== PAGE 1 ====================
      {
        properties: { page: { size: pageSize, margin: pageMargin } },
        children: [
          buildLetterheadTable(),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 140, after: 140 },
            children: [
              new TextRun({
                text: 'OJT PERFORMANCE RATING REPORT',
                bold: true,
                size: 23,
                color: '111827',
                font: DOC_FONT,
              }),
            ],
          }),
          ...buildFullLineFieldRow([{ label: "Student's Name:", value: record.student_name }]),
          ...buildFullLineFieldRow([{ label: 'Course:', value: record.course }]),
          ...buildFullLineFieldRow([{ label: 'Training Company/Agency:', value: record.company_name }]),
          ...buildFullLineFieldRow([{ label: 'Company/Agency Address:', value: record.company_address }]),
          ...buildFullLineFieldRow([
            { label: 'Contact Person:', value: record.contact_person, flex: 1.4 },
            { label: 'Contact No.:', value: record.contact_no, flex: 1 },
          ]),
          ...buildFullLineFieldRow(
            [
              { label: 'Inclusive Date of Training: From:', value: record.training_from, flex: 1.1 },
              { label: 'to', value: record.training_to, flex: 1.1 },
              { label: 'No. of Hours:', value: record.rendered_hours, flex: 0.9 },
            ],
            { afterSpacing: 80 }
          ),
          new Paragraph({
            spacing: { before: 20, after: 75 },
            children: [
              new TextRun({ text: 'Direction: ', bold: true, italics: true, size: 16, font: DOC_FONT }),
              new TextRun({
                text: "This form seeks your objective, honest and fair evaluation of the student-trainee's performance. Please indicate your rating by checking the appropriate number using the scale below:",
                italics: true,
                size: 16,
                font: DOC_FONT,
              }),
            ],
          }),
          scaleTable,
          makeTinySpacer(120),
          page1CriteriaTable,
        ],
      },
      // ==================== PAGE 2 ====================
      {
        properties: { page: { size: pageSize, margin: pageMargin } },
        children: [
          buildLetterheadTable(),
          makeTinySpacer(160),
          page2CriteriaTable,
          new Paragraph({
            spacing: { before: 80, after: 25 },
            children: [
              new TextRun({
                text: 'Adopted from: DOLE Region 6 (OJT Manual)',
                italics: true,
                size: 15,
                font: DOC_FONT,
              }),
            ],
          }),
          new Paragraph({
            spacing: { before: 0, after: 90 },
            children: [
              new TextRun({
                text: 'Note: Please return to the OJT/Practicum/Internship Coordinator in a sealed envelope. Thank you very much. (1: 70-74; 2:75-81; 3:82-88; 4:89-94; 5:95-100)',
                italics: true,
                size: 15,
                font: DOC_FONT,
              }),
            ],
          }),
          ...buildRuledSection({
            heading: 'Comments/Suggestions:',
            inlineHeading: true,
            bodyText: record.comments_suggestions,
            minLines: 4,
            afterSpacing: 160,
          }),
          buildRaterSignatureTable(),
        ],
      },
      // ==================== PAGE 3 ====================
      {
        properties: { page: { size: pageSize, margin: pageMargin } },
        children: [
          buildLetterheadTable(),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 140, after: 20 },
            children: [
              new TextRun({
                text: 'FEEDBACK FORM',
                bold: true,
                size: 23,
                color: '111827',
                font: DOC_FONT,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 180 },
            children: [
              new TextRun({
                text: '(STUDENT TRAINEES/INTERNS)',
                bold: true,
                size: 20,
                color: '111827',
                font: DOC_FONT,
              }),
            ],
          }),
          ...buildFullLineFieldRow(
            [{ label: 'NAME OF THE:', value: record.company_name }],
            { boldLabels: true }
          ),
          ...buildFullLineFieldRow([{ label: 'Address:', value: record.company_address }], { boldLabels: true }),
          ...buildFullLineFieldRow([{ label: 'Name of Trainee:', value: record.student_name }], { boldLabels: true }),
          ...buildFullLineFieldRow(
            [{ label: 'Training Period:', value: trainingPeriodStr }],
            { boldLabels: true, afterSpacing: 110 }
          ),
          ...buildRuledSection({
            heading: 'STRENGTHS:',
            inlineHeading: false,
            bodyText: record.strengths,
            minLines: 5,
            afterSpacing: 100,
          }),
          ...buildRuledSection({
            heading: 'NEEDS IMPROVEMENT:',
            inlineHeading: false,
            bodyText: record.needs_improvement,
            minLines: 5,
            afterSpacing: 100,
          }),
          ...buildRuledSection({
            heading: 'RECOMMENDATIONS:',
            inlineHeading: false,
            bodyText: record.recommendations,
            minLines: 5,
            afterSpacing: 180,
          }),
          buildRaterSignatureTable(),
        ],
      },
    ],
  });

  return Packer.toBlob(doc);
}
