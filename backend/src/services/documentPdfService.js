import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { ASSETS_DIR } from "../config/paths.js";

const PINE = "#14453b";
const INK = "#1f2a26";
const SOFT = "#5b6560";
const FAINT = "#8a938e";
const HAIRLINE = "#d8ddd9";
const CLAY = "#8f3b2f";

const PAGE_MARGIN = 48;
const HEADER_BAND = 118;
const FOOTER_BAND = 64;

export function clinicIdentity(general) {
  return {
    name: general.clinicName?.trim() || "AbsoluteCare Therapy Center",
    address: general.address?.trim() || "",
    phone: general.phone?.trim() || "",
    email: general.email?.trim() || "",
    currency: general.currency?.trim() || "PHP",
    timezone: general.timezone?.trim() || "Asia/Manila",
  };
}

const contentWidth = (doc) => doc.page.width - PAGE_MARGIN * 2;

function ensureSpace(doc, height) {
  if (doc.y + height <= doc.page.height - FOOTER_BAND - 6) return false;
  doc.addPage();
  doc.x = PAGE_MARGIN;
  doc.y = HEADER_BAND;
  return true;
}

function columnWidths(doc, count) {
  const total = contentWidth(doc);
  const ratios = {
    2: [0.45, 0.55],
    3: [0.45, 0.25, 0.3],
    4: [0.25, 0.25, 0.25, 0.25],
    5: [0.16, 0.18, 0.18, 0.12, 0.36],
  };
  const chosen =
    ratios[count] ?? Array.from({ length: count }, () => 1 / count);
  const widths = chosen.map((ratio) => Math.floor(total * ratio));
  const used = widths.reduce((totalWidth, width) => totalWidth + width, 0);
  const last = widths.length - 1;
  if (last >= 0) widths[last] = (widths[last] ?? 0) + (total - used);
  return widths;
}

function drawFact(doc, label, value) {
  const labelWidth = 165;
  const valueWidth = contentWidth(doc) - labelWidth - 8;
  doc.font("Helvetica").fontSize(9);
  const height =
    Math.max(
      doc.heightOfString(label || " ", { width: labelWidth, lineGap: 1 }),
      doc.heightOfString(value || " ", { width: valueWidth, lineGap: 1 }),
      11,
    ) + 6;
  ensureSpace(doc, height);
  const y = doc.y;
  doc
    .fillColor(SOFT)
    .text(label, PAGE_MARGIN, y, { width: labelWidth, lineGap: 1 });
  doc.fillColor(INK).text(value, PAGE_MARGIN + labelWidth + 8, y, {
    width: valueWidth,
    lineGap: 1,
  });
  doc.x = PAGE_MARGIN;
  doc.y = y + height;
}

function drawTable(doc, table, fill) {
  const widths = columnWidths(doc, table.columns.length);
  const widthAt = (index) => (widths[index] ?? 40) - 6;
  const ruleAt = (y, color, lineWidth) => {
    doc
      .moveTo(PAGE_MARGIN, y)
      .lineTo(PAGE_MARGIN + contentWidth(doc), y)
      .strokeColor(color)
      .lineWidth(lineWidth)
      .stroke();
  };
  const drawHead = () => {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(PINE);
    const y = doc.y;
    let x = PAGE_MARGIN;
    let height = 10;
    table.columns.forEach((column, index) => {
      const width = widthAt(index);
      doc.text(fill(column), x, y, { width, lineGap: 1 });
      height = Math.max(
        height,
        doc.heightOfString(column, { width, lineGap: 1 }),
      );
      x += widths[index] ?? 40;
    });
    const after = y + height + 5;
    ruleAt(after, HAIRLINE, 0.6);
    doc.x = PAGE_MARGIN;
    doc.y = after + 3;
  };

  ensureSpace(doc, 44);
  drawHead();

  if (!table.rows.length) {
    doc
      .font("Helvetica-Oblique")
      .fontSize(8.5)
      .fillColor(SOFT)
      .text(table.emptyText ?? "No records.", PAGE_MARGIN, doc.y, {
        width: contentWidth(doc),
      });
    doc.moveDown(0.7);
    return;
  }

  for (const row of table.rows) {
    const cells = table.columns.map((_, index) => row[index] ?? "—");
    doc.font("Helvetica").fontSize(8.5);
    let rowHeight = 12;
    cells.forEach((cell, index) => {
      rowHeight = Math.max(
        rowHeight,
        doc.heightOfString(fill(cell) || " ", {
          width: widthAt(index),
          lineGap: 1,
        }) + 7,
      );
    });
    if (ensureSpace(doc, rowHeight)) drawHead();
    const y = doc.y;
    let x = PAGE_MARGIN;
    cells.forEach((cell, index) => {
      doc
        .fillColor(index === 0 ? INK : SOFT)
        .text(fill(cell) || "—", x, y, { width: widthAt(index), lineGap: 1 });
      x += widths[index] ?? 40;
    });
    const after = y + rowHeight;
    ruleAt(after, "#eef1ef", 0.5);
    doc.x = PAGE_MARGIN;
    doc.y = after + 2;
  }
  doc.moveDown(0.7);
}

function drawSection(doc, section, fill) {
  if (section.heading) {
    ensureSpace(doc, 42);
    doc.moveDown(0.7);
    doc
      .font("Helvetica-Bold")
      .fontSize(11)
      .fillColor(PINE)
      .text(fill(section.heading));
    doc.moveDown(0.3);
  }
  for (const paragraph of section.paragraphs ?? []) {
    doc
      .font("Helvetica")
      .fontSize(9.5)
      .fillColor(INK)
      .text(fill(paragraph), { lineGap: 1.5 });
    doc.moveDown(0.4);
  }
  for (const [label, value] of section.facts ?? []) {
    drawFact(doc, fill(label), fill(value));
  }
  for (const table of section.tables ?? []) drawTable(doc, table, fill);
  if (section.note) {
    doc.moveDown(0.3);
    doc
      .font("Helvetica-Oblique")
      .fontSize(8.5)
      .fillColor(SOFT)
      .text(fill(section.note), { lineGap: 1.2 });
    doc.moveDown(0.4);
  }
}

function drawSignatureBlock(doc, input) {
  const width = contentWidth(doc);
  const colWidth = 200;
  const secondX = PAGE_MARGIN + width - colWidth;
  const disclaimer =
    "Electronically issued. This document is valid without a handwritten signature; its authenticity can be checked with the tracking number at the address in the footer.";

  doc.font("Helvetica").fontSize(7.5);
  const issuerHeight = doc.heightOfString(input.issuerLine, {
    width: colWidth,
    lineGap: 1,
  });
  const labelsHeight = 10 + Math.max(issuerHeight, 10);
  doc.font("Helvetica-Oblique").fontSize(7);
  const noteHeight = doc.heightOfString(disclaimer, { width, lineGap: 1 });
  const lineOffset = 30;
  const total = lineOffset + 4 + labelsHeight + 10 + noteHeight;

  ensureSpace(doc, total + 8);
  const y = doc.y + 8;
  for (const x of [PAGE_MARGIN, secondX]) {
    doc
      .moveTo(x, y + lineOffset)
      .lineTo(x + colWidth, y + lineOffset)
      .strokeColor(HAIRLINE)
      .lineWidth(0.5)
      .stroke();
  }
  const labelY = y + lineOffset + 4;
  doc
    .font("Helvetica")
    .fontSize(7.5)
    .fillColor(SOFT)
    .text("Issued by", PAGE_MARGIN, labelY, { width: colWidth })
    .text(input.issuerLine, PAGE_MARGIN, labelY + 10, {
      width: colWidth,
      lineGap: 1,
    })
    .text("Received by (signature)", secondX, labelY, { width: colWidth });
  const noteY = labelY + labelsHeight + 10;
  doc
    .font("Helvetica-Oblique")
    .fontSize(7)
    .fillColor(FAINT)
    .text(disclaimer, PAGE_MARGIN, noteY, { width, lineGap: 1 });
  doc.x = PAGE_MARGIN;
  doc.y = noteY + noteHeight;
}

function verifyHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function fitText(doc, text, width) {
  if (doc.widthOfString(text) <= width) return text;
  let value = text;
  while (value.length > 1 && doc.widthOfString(`${value}…`) > width) {
    value = value.slice(0, -1);
  }
  return `${value}…`;
}

function drawHeader(doc, input, pageIndex) {
  doc.save();
  const pageWidth = doc.page.width;
  const contentRight = pageWidth - PAGE_MARGIN;
  const leftWidth = 270;
  const logoPath = path.join(ASSETS_DIR, "email/logo.png");
  const hasLogo = fs.existsSync(logoPath);
  let leftY = 30;
  if (hasLogo) {
    doc.image(logoPath, PAGE_MARGIN, leftY, { height: 30 });
    leftY += 35;
  }
  const nameSize = hasLogo ? 10 : 13;
  doc.font("Helvetica-Bold").fontSize(nameSize).fillColor(PINE);
  doc.text(fitText(doc, input.clinic.name, leftWidth), PAGE_MARGIN, leftY, {
    width: leftWidth,
    lineBreak: false,
  });
  const contact = [input.clinic.address, input.clinic.phone, input.clinic.email]
    .filter(Boolean)
    .join(" · ");
  if (contact) {
    doc
      .font("Helvetica")
      .fontSize(7.5)
      .fillColor(SOFT)
      .text(contact, PAGE_MARGIN, leftY + nameSize + 4, {
        width: leftWidth,
        height: 20,
        ellipsis: true,
        lineGap: 1,
      });
  }

  const rightWidth = 210;
  const rightX = contentRight - rightWidth;
  doc
    .font("Helvetica")
    .fontSize(6.5)
    .fillColor(FAINT)
    .text("TRACKING NUMBER", rightX, 32, {
      width: rightWidth,
      align: "right",
      lineBreak: false,
    });

  doc.font("Helvetica").fontSize(9);
  const trackingWidth = Math.min(
    doc.widthOfString(input.trackingNumber) + 14,
    rightWidth,
  );
  const boxX = contentRight - trackingWidth;
  doc
    .roundedRect(boxX, 43, trackingWidth, 18, 2)
    .strokeColor(HAIRLINE)
    .lineWidth(0.6)
    .stroke();
  doc.fillColor(INK).text(input.trackingNumber, boxX + 7, 48, {
    width: trackingWidth - 14,
    align: "center",
    lineBreak: false,
  });

  let noteY = 68;
  if (pageIndex > 0) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(PINE);
    doc.text(fitText(doc, input.payload.title, rightWidth), rightX, noteY, {
      width: rightWidth,
      align: "right",
      lineBreak: false,
    });
    noteY += 13;
  }
  if (!input.verifyIsPublic) {
    doc
      .font("Helvetica")
      .fontSize(6.5)
      .fillColor(CLAY)
      .text("Verification URL is not public", rightX, noteY, {
        width: rightWidth,
        align: "right",
        lineBreak: false,
      });
  }

  doc
    .moveTo(PAGE_MARGIN, 108)
    .lineTo(contentRight, 108)
    .strokeColor(HAIRLINE)
    .lineWidth(0.5)
    .stroke();
  doc.restore();
}

function drawFooter(doc, input, page, total, qrBuffer) {
  doc.save();
  const pageHeight = doc.page.height;
  const contentRight = doc.page.width - PAGE_MARGIN;
  const qrSize = qrBuffer ? 44 : 0;
  const width = contentRight - PAGE_MARGIN - (qrSize ? qrSize + 8 : 0);
  doc
    .moveTo(PAGE_MARGIN, pageHeight - 58)
    .lineTo(contentRight, pageHeight - 58)
    .strokeColor(HAIRLINE)
    .lineWidth(0.5)
    .stroke();
  if (qrBuffer) {
    doc.image(qrBuffer, contentRight - qrSize, pageHeight - 54, {
      width: qrSize,
      height: qrSize,
    });
  }
  const pageLabel = `Page ${page} of ${total}`;
  const pageLabelWidth = 80;
  doc.font("Helvetica").fontSize(7).fillColor(SOFT);
  doc.text(
    fitText(doc, input.issuerLine, width - pageLabelWidth - 12),
    PAGE_MARGIN,
    pageHeight - 50,
    { width: width - pageLabelWidth - 12, lineBreak: false },
  );
  doc.text(pageLabel, contentRight - pageLabelWidth, pageHeight - 50, {
    width: pageLabelWidth,
    align: "right",
    lineBreak: false,
  });
  doc.fontSize(6.5).fillColor(SOFT);
  doc.text(
    fitText(doc, `Verify: ${input.verificationUrl}`, width),
    PAGE_MARGIN,
    pageHeight - 39,
    { width, lineBreak: false },
  );
  doc.fontSize(6.5).fillColor(FAINT);
  doc.text(
    fitText(
      doc,
      `Confidential. Issued by ${input.clinic.name}. Authenticity can be checked at ${verifyHost(input.verificationUrl)}.`,
      width,
    ),
    PAGE_MARGIN,
    pageHeight - 28,
    { width, lineBreak: false },
  );
  doc.restore();
}

export async function renderDocumentPdf(input) {
  const doc = new PDFDocument({
    size: "A4",
    margins: {
      top: HEADER_BAND,
      bottom: FOOTER_BAND,
      left: PAGE_MARGIN,
      right: PAGE_MARGIN,
    },
    bufferPages: true,
    info: {
      Title: input.payload.title,
      Author: input.clinic.name,
      Subject: input.trackingNumber,
      Creator: "AbsoluteCare",
    },
  });

  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const fill = (text) => text.replaceAll("{{tracking}}", input.trackingNumber);

  doc.fillColor(INK).font("Helvetica");
  doc
    .font("Helvetica-Bold")
    .fontSize(18)
    .fillColor(PINE)
    .text(input.payload.title, { width: contentWidth(doc) });
  doc.moveDown(0.5);

  for (const section of input.payload.sections) {
    drawSection(doc, section, fill);
  }
  drawSignatureBlock(doc, input);

  const qrBuffer = input.verificationUrl
    ? await QRCode.toBuffer(input.verificationUrl, { width: 88, margin: 1 })
    : null;
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    doc.page.margins.bottom = 0;
    drawHeader(doc, input, index - range.start);
    drawFooter(doc, input, index - range.start + 1, range.count, qrBuffer);
  }

  doc.end();
  return finished;
}
