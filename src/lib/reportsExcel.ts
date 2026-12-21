import { strToU8, zipSync } from 'fflate';
import {
  computeReportModel,
  EST_F_LABELS,
  EST_OT_LABELS,
  T_MISION,
  type ReportInput,
  type ReportModel,
} from './reportsData';

const AZUL = '00324B';
const NARANJA = 'F7841C';
const AZUL_CLARO = 'DCE6EC';
const CLP = '"$"#,##0';
const H1 = '0.0';
const PCT = '0.0%';
const DT = 'dd-mm-yyyy hh:mm';
const D_ONLY = 'dd-mm-yyyy';
const LAM_FMT = '0.0000';

const SEM_FILL: Record<string, string> = {
  Verde: 'D9F2D9',
  Amarillo: 'FFF3C4',
  'Rojo · Vencido': 'F8D0D0',
  'Azul · En espera': 'CFE2F3',
};

const CLAS_FILL: Record<string, string> = {
  Alta: 'F8D0D0',
  Media: 'FFF3C4',
  Baja: 'D9F2D9',
};

function escXml(s: string): string {
  // Quita caracteres de control no válidos en XML 1.0
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(n: number): string {
  let s = '';
  let c = n;
  while (c > 0) {
    const r = (c - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s;
}

function cellRef(row: number, col: number): string {
  return `${colLetter(col)}${row}`;
}

function dateToExcelSerial(d: Date): number {
  const utcMs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
  return (utcMs - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function isoDateToExcelSerial(iso: string): number {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  return (Date.UTC(y, m - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function fd(iso: string): string {
  return `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
}

function fmtDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${d.getFullYear()}`;
}

function fmtDateTime(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${fmtDate(d)} ${hh}:${mi}`;
}

function clpText(v: number): string {
  const n = Math.round(v);
  const abs = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (n < 0 ? '-$' : '$') + abs;
}

function coma1(v: number): string {
  return v.toFixed(1).replace('.', ',');
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

interface StyleSpec {
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  fontColor?: string;
  fill?: string;
  border?: boolean;
  numFmt?: string;
  hAlign?: 'left' | 'center' | 'right';
  vAlign?: 'top' | 'center' | 'bottom';
  wrap?: boolean;
}

class StyleRegistry {
  private numFmts: { id: number; code: string }[] = [];
  private numFmtMap = new Map<string, number>();
  private fonts: string[] = [];
  private fontMap = new Map<string, number>();
  private fills: string[] = [];
  private fillMap = new Map<string, number>();
  private borders: string[] = [];
  private borderMap = new Map<string, number>();
  private xfs: string[] = [];
  private xfMap = new Map<string, number>();

  constructor() {
    // Valores base requeridos por Excel
    this.fonts.push('<font><sz val="11"/><name val="Calibri"/></font>');
    this.fontMap.set('11|0|0|', 0);
    this.fills.push('<fill><patternFill patternType="none"/></fill>');
    this.fills.push('<fill><patternFill patternType="gray125"/></fill>');
    this.fillMap.set('', 0);
    this.borders.push('<border><left/><right/><top/><bottom/><diagonal/></border>');
    this.borderMap.set('0', 0);
    this.xfs.push('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');
    this.xfMap.set('0|0|0|0|||0', 0);
  }

  private getNumFmt(code?: string): number {
    if (!code) return 0;
    const ex = this.numFmtMap.get(code);
    if (ex !== undefined) return ex;
    const id = 164 + this.numFmts.length;
    this.numFmts.push({ id, code });
    this.numFmtMap.set(code, id);
    return id;
  }

  private getFont(size = 11, bold = false, italic = false, color = ''): number {
    const key = `${size}|${bold ? 1 : 0}|${italic ? 1 : 0}|${color}`;
    const ex = this.fontMap.get(key);
    if (ex !== undefined) return ex;
    const parts = ['<font>'];
    if (bold) parts.push('<b/>');
    if (italic) parts.push('<i/>');
    parts.push(`<sz val="${size}"/>`);
    if (color) parts.push(`<color rgb="FF${color}"/>`);
    parts.push('<name val="Calibri"/></font>');
    const id = this.fonts.length;
    this.fonts.push(parts.join(''));
    this.fontMap.set(key, id);
    return id;
  }

  private getFill(rgb = ''): number {
    if (!rgb) return 0;
    const ex = this.fillMap.get(rgb);
    if (ex !== undefined) return ex;
    const id = this.fills.length;
    this.fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`);
    this.fillMap.set(rgb, id);
    return id;
  }

  private getBorder(hasBorder = false): number {
    if (!hasBorder) return 0;
    const ex = this.borderMap.get('1');
    if (ex !== undefined) return ex;
    const id = this.borders.length;
    const side = '<color rgb="FFBFC9D1"/>';
    this.borders.push(
      `<border><left style="thin">${side}</left><right style="thin">${side}</right><top style="thin">${side}</top><bottom style="thin">${side}</bottom><diagonal/></border>`,
    );
    this.borderMap.set('1', id);
    return id;
  }

  style(spec: StyleSpec): number {
    const numFmtId = this.getNumFmt(spec.numFmt);
    const fontId = this.getFont(spec.fontSize ?? 11, Boolean(spec.bold), Boolean(spec.italic), spec.fontColor ?? '');
    const fillId = this.getFill(spec.fill ?? '');
    const borderId = this.getBorder(Boolean(spec.border));
    const h = spec.hAlign ?? '';
    const v = spec.vAlign ?? '';
    const w = spec.wrap ? '1' : '0';
    const key = `${numFmtId}|${fontId}|${fillId}|${borderId}|${h}|${v}|${w}`;
    const ex = this.xfMap.get(key);
    if (ex !== undefined) return ex;
    const attrs = [
      `numFmtId="${numFmtId}"`,
      `fontId="${fontId}"`,
      `fillId="${fillId}"`,
      `borderId="${borderId}"`,
      'xfId="0"',
    ];
    if (numFmtId) attrs.push('applyNumberFormat="1"');
    if (fontId) attrs.push('applyFont="1"');
    if (fillId) attrs.push('applyFill="1"');
    if (borderId) attrs.push('applyBorder="1"');
    const hasAlign = Boolean(h || v || spec.wrap);
    if (hasAlign) attrs.push('applyAlignment="1"');
    let xml = `<xf ${attrs.join(' ')}>`;
    if (hasAlign) {
      const al: string[] = [];
      if (h) al.push(`horizontal="${h}"`);
      if (v) al.push(`vertical="${v}"`);
      if (spec.wrap) al.push('wrapText="1"');
      xml += `<alignment ${al.join(' ')}/>`;
    }
    xml += '</xf>';
    const id = this.xfs.length;
    this.xfs.push(xml);
    this.xfMap.set(key, id);
    return id;
  }

  toXml(): string {
    const nfXml = this.numFmts.length
      ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((n) => `<numFmt numFmtId="${n.id}" formatCode="${escXml(n.code)}"/>`).join('')}</numFmts>`
      : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${nfXml}<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts><fills count="${this.fills.length}">${this.fills.join('')}</fills><borders count="${this.borders.length}">${this.borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

type CellValue = string | number | Date | null | undefined;

interface CellData {
  value: CellValue;
  styleId: number;
  isDate?: boolean;
}

class SheetBuilder {
  readonly name: string;
  readonly tabColor: string;
  readonly hidden: boolean;
  private rows = new Map<number, Map<number, CellData>>();
  private rowHeights = new Map<number, number>();
  private colWidths = new Map<number, number>();
  private merges: string[] = [];
  autoFilterRef: string | null = null;
  printTitleRows: string | null = null;
  freezeCol = 0;
  freezeRow = 0;
  showGridLines = false;
  zoomScale: number | null = null;
  fitToHeight = 0;
  hasDrawing = false;

  constructor(name: string, opts?: { tabColor?: string; hidden?: boolean; showGridLines?: boolean }) {
    this.name = name;
    this.tabColor = opts?.tabColor ?? AZUL;
    this.hidden = Boolean(opts?.hidden);
    this.showGridLines = opts?.showGridLines ?? false;
  }

  setCell(row: number, col: number, value: CellValue, styleId = 0, isDate = false): void {
    let r = this.rows.get(row);
    if (!r) {
      r = new Map();
      this.rows.set(row, r);
    }
    r.set(col, { value, styleId, isDate });
  }

  setRowHeight(row: number, height: number): void {
    this.rowHeights.set(row, height);
  }

  setColWidths(widths: number[], startCol = 1): void {
    widths.forEach((w, i) => this.colWidths.set(startCol + i, w));
  }

  setColWidth(col: number, width: number): void {
    this.colWidths.set(col, width);
  }

  merge(r1: number, c1: number, r2: number, c2: number): void {
    this.merges.push(`${cellRef(r1, c1)}:${cellRef(r2, c2)}`);
  }

  setFreeze(col: number, row: number): void {
    this.freezeCol = col;
    this.freezeRow = row;
  }

  toXml(): string {
    let maxRow = 1;
    let maxCol = 1;
    const sortedRows = [...this.rows.keys()].sort((a, b) => a - b);
    for (const r of sortedRows) {
      if (r > maxRow) maxRow = r;
      const cols = this.rows.get(r)!;
      for (const c of cols.keys()) if (c > maxCol) maxCol = c;
    }

    const viewAttrs = [`showGridLines="${this.showGridLines ? 1 : 0}"`];
    if (this.zoomScale) viewAttrs.push(`zoomScale="${this.zoomScale}"`);
    viewAttrs.push('workbookViewId="0"');

    let paneXml = '<selection activeCell="A1" sqref="A1"/>';
    if (this.freezeCol > 0 || this.freezeRow > 0) {
      const topLeft = cellRef(this.freezeRow + 1, this.freezeCol + 1);
      const activePane = this.freezeCol > 0 && this.freezeRow > 0 ? 'bottomRight' : this.freezeRow > 0 ? 'bottomLeft' : 'topRight';
      const paneAttrs = [];
      if (this.freezeCol > 0) paneAttrs.push(`xSplit="${this.freezeCol}"`);
      if (this.freezeRow > 0) paneAttrs.push(`ySplit="${this.freezeRow}"`);
      paneAttrs.push(`topLeftCell="${topLeft}"`, `activePane="${activePane}"`, 'state="frozen"');
      paneXml = `<pane ${paneAttrs.join(' ')}/><selection pane="${activePane}" activeCell="A1" sqref="A1"/>`;
    }

    const sortedCols = [...this.colWidths.keys()].sort((a, b) => a - b);
    const colsXml = sortedCols.length
      ? `<cols>${sortedCols.map((c) => `<col min="${c}" max="${c}" width="${this.colWidths.get(c)}" customWidth="1"/>`).join('')}</cols>`
      : '';

    const rowXmls: string[] = [];
    for (const r of sortedRows) {
      const colsMap = this.rows.get(r)!;
      const cKeys = [...colsMap.keys()].sort((a, b) => a - b);
      const ht = this.rowHeights.get(r);
      const rAttr = ht ? `r="${r}" ht="${ht}" customHeight="1"` : `r="${r}"`;
      const cells: string[] = [];
      for (const c of cKeys) {
        const cell = colsMap.get(c)!;
        const ref = cellRef(r, c);
        const sAttr = cell.styleId ? ` s="${cell.styleId}"` : '';
        if (cell.value === null || cell.value === undefined) {
          if (cell.styleId) cells.push(`<c r="${ref}"${sAttr}/>`);
        } else if (cell.value instanceof Date) {
          cells.push(`<c r="${ref}"${sAttr} t="n"><v>${dateToExcelSerial(cell.value)}</v></c>`);
        } else if (typeof cell.value === 'number') {
          if (Number.isFinite(cell.value)) {
            cells.push(`<c r="${ref}"${sAttr} t="n"><v>${cell.value}</v></c>`);
          } else {
            cells.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t>—</t></is></c>`);
          }
        } else {
          cells.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${escXml(cell.value)}</t></is></c>`);
        }
      }
      rowXmls.push(`<row ${rAttr}>${cells.join('')}</row>`);
    }

    const afXml = this.autoFilterRef ? `<autoFilter ref="${this.autoFilterRef}"/>` : '';
    const mergeXml = this.merges.length
      ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '';
    const drawingXml = this.hasDrawing
      ? '<drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/>'
      : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><tabColor rgb="FF${this.tabColor}"/><outlinePr summaryBelow="1" summaryRight="1"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${cellRef(maxRow, maxCol)}"/><sheetViews><sheetView ${viewAttrs.join(' ')}>${paneXml}</sheetView></sheetViews><sheetFormatPr baseColWidth="8" defaultRowHeight="15"/>${colsXml}<sheetData>${rowXmls.join('')}</sheetData>${afXml}${mergeXml}<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/><pageSetup orientation="landscape" paperSize="9" fitToHeight="${this.fitToHeight}" fitToWidth="1"/>${drawingXml}</worksheet>`;
  }
}

function buildChartsXml(na: number, nt: number): { drawing: string; charts: string[] } {
  const areaEnd = Math.max(3, 2 + na);
  const topEnd = Math.max(18, 17 + nt);

  const catTxPr =
    '<txPr><a:bodyPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" rot="-2700000" anchor="ctr"/><a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:pPr><a:defRPr sz="800"/></a:pPr><a:r><a:t></a:t></a:r><a:endParaRPr sz="800"/></a:p></txPr>';
  const titleXml = (t: string) =>
    `<title><tx><rich><a:bodyPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/><a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:pPr><a:defRPr/></a:pPr><a:r><a:t>${escXml(t)}</a:t></a:r></a:p></rich></tx></title>`;
  const fillXml = (rgb: string) =>
    `<spPr><a:solidFill xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:srgbClr val="${rgb}"/></a:solidFill><a:ln xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:prstDash val="solid"/></a:ln></spPr>`;
  const catAx = `<catAx><axId val="10"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="b"/><majorTickMark val="none"/><minorTickMark val="none"/>${catTxPr}<crossAx val="100"/><lblOffset val="100"/></catAx>`;

  const chart1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart>${titleXml('Fallas y hallazgos por área')}<plotArea><barChart><barDir val="col"/><grouping val="clustered"/><ser><idx val="0"/><order val="0"/><tx><strRef><f>'Datos gráficos'!U2</f></strRef></tx>${fillXml(AZUL)}<cat><strRef><f>'Datos gráficos'!$T$3:$T$${areaEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$U$3:$U$${areaEnd}</f></numRef></val></ser><gapWidth val="150"/><axId val="10"/><axId val="100"/></barChart>${catAx}<valAx><axId val="100"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="l"/><majorGridlines/>${titleXml('Cantidad')}<majorTickMark val="none"/><minorTickMark val="none"/><crossAx val="10"/></valAx></plotArea><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>`;

  const chart2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart>${titleXml('Pareto de fallas por activo')}<plotArea><barChart><barDir val="col"/><grouping val="clustered"/><ser><idx val="0"/><order val="0"/><tx><strRef><f>'Datos gráficos'!U17</f></strRef></tx>${fillXml(AZUL)}<cat><strRef><f>'Datos gráficos'!$T$18:$T$${topEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$U$18:$U$${topEnd}</f></numRef></val></ser><gapWidth val="150"/><axId val="10"/><axId val="100"/></barChart><lineChart><grouping val="standard"/><ser><idx val="1"/><order val="1"/><tx><strRef><f>'Datos gráficos'!V17</f></strRef></tx><spPr><a:ln xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" w="25000"><a:solidFill><a:srgbClr val="${NARANJA}"/></a:solidFill><a:prstDash val="solid"/></a:ln></spPr><marker><symbol val="circle"/><size val="6"/><spPr><a:solidFill xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:srgbClr val="${NARANJA}"/></a:solidFill><a:ln xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:prstDash val="solid"/></a:ln></spPr></marker><val><numRef><f>'Datos gráficos'!$V$18:$V$${topEnd}</f></numRef></val></ser><axId val="10"/><axId val="200"/></lineChart>${catAx}<valAx><axId val="100"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="l"/><majorGridlines/>${titleXml('Fallas')}<majorTickMark val="none"/><minorTickMark val="none"/><crossAx val="10"/><crosses val="min"/></valAx><valAx><axId val="200"/><scaling><orientation val="minMax"/><max val="100"/><min val="0"/></scaling><delete val="0"/><axPos val="r"/><majorGridlines/>${titleXml('% acumulado')}<majorTickMark val="none"/><minorTickMark val="none"/><crossAx val="10"/><crosses val="max"/></valAx></plotArea><legend><legendPos val="b"/></legend><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>`;

  const chart3 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart>${titleXml('Disponibilidad por área (%)')}<plotArea><barChart><barDir val="col"/><grouping val="clustered"/><ser><idx val="0"/><order val="0"/><tx><strRef><f>'Datos gráficos'!V2</f></strRef></tx>${fillXml('2E8B57')}<cat><strRef><f>'Datos gráficos'!$T$3:$T$${areaEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$V$3:$V$${areaEnd}</f></numRef></val></ser><gapWidth val="150"/><axId val="10"/><axId val="100"/></barChart>${catAx}<valAx><axId val="100"/><scaling><orientation val="minMax"/><max val="100"/><min val="0"/></scaling><delete val="0"/><axPos val="l"/><majorGridlines/><majorTickMark val="none"/><minorTickMark val="none"/><crossAx val="10"/></valAx></plotArea><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>`;

  const chart4 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart>${titleXml('MTBF y MTTR por área')}<plotArea><barChart><barDir val="col"/><grouping val="clustered"/><ser><idx val="0"/><order val="0"/><tx><strRef><f>'Datos gráficos'!W2</f></strRef></tx>${fillXml(AZUL)}<cat><strRef><f>'Datos gráficos'!$T$3:$T$${areaEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$W$3:$W$${areaEnd}</f></numRef></val></ser><ser><idx val="1"/><order val="1"/><tx><strRef><f>'Datos gráficos'!X2</f></strRef></tx>${fillXml(NARANJA)}<cat><strRef><f>'Datos gráficos'!$T$3:$T$${areaEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$X$3:$X$${areaEnd}</f></numRef></val></ser><gapWidth val="150"/><axId val="10"/><axId val="100"/></barChart>${catAx}<valAx><axId val="100"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="l"/><majorGridlines/>${titleXml('Horas hábiles')}<majorTickMark val="none"/><minorTickMark val="none"/><crossAx val="10"/></valAx></plotArea><legend><legendPos val="b"/></legend><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>`;

  const chart5 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart>${titleXml('Costos por área (documentos y repuestos aparte)')}<plotArea><barChart><barDir val="col"/><grouping val="clustered"/><ser><idx val="0"/><order val="0"/><tx><strRef><f>'Datos gráficos'!Y2</f></strRef></tx>${fillXml(AZUL)}<cat><strRef><f>'Datos gráficos'!$T$3:$T$${areaEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$Y$3:$Y$${areaEnd}</f></numRef></val></ser><ser><idx val="1"/><order val="1"/><tx><strRef><f>'Datos gráficos'!Z2</f></strRef></tx>${fillXml(NARANJA)}<cat><strRef><f>'Datos gráficos'!$T$3:$T$${areaEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$Z$3:$Z$${areaEnd}</f></numRef></val></ser><gapWidth val="150"/><axId val="10"/><axId val="100"/></barChart>${catAx}<valAx><axId val="100"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="l"/><majorGridlines/>${titleXml('CLP')}<numFmt formatCode="&quot;$&quot;#,##0" sourceLinked="0"/><majorTickMark val="none"/><minorTickMark val="none"/><crossAx val="10"/></valAx></plotArea><legend><legendPos val="b"/></legend><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>`;

  const chart6 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart>${titleXml('Cumplimiento preventivo por área (%)')}<plotArea><barChart><barDir val="col"/><grouping val="clustered"/><ser><idx val="0"/><order val="0"/><tx><strRef><f>'Datos gráficos'!AA2</f></strRef></tx>${fillXml(NARANJA)}<cat><strRef><f>'Datos gráficos'!$T$3:$T$${areaEnd}</f></strRef></cat><val><numRef><f>'Datos gráficos'!$AA$3:$AA$${areaEnd}</f></numRef></val></ser><gapWidth val="150"/><axId val="10"/><axId val="100"/></barChart>${catAx}<valAx><axId val="100"/><scaling><orientation val="minMax"/><max val="100"/><min val="0"/></scaling><delete val="0"/><axPos val="l"/><majorGridlines/><majorTickMark val="none"/><minorTickMark val="none"/><crossAx val="10"/></valAx></plotArea><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>`;

  const anchors = [
    { id: 1, col: 0, row: 0, cx: 6120000, cy: 3060000 },
    { id: 2, col: 10, row: 0, cx: 6840000, cy: 3060000 },
    { id: 3, col: 0, row: 17, cx: 6120000, cy: 3060000 },
    { id: 4, col: 10, row: 17, cx: 6120000, cy: 3060000 },
    { id: 5, col: 0, row: 34, cx: 6120000, cy: 3060000 },
    { id: 6, col: 10, row: 34, cx: 6120000, cy: 3060000 },
  ];

  const drawing = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing">${anchors
    .map(
      (a) =>
        `<oneCellAnchor><from><col>${a.col}</col><colOff>0</colOff><row>${a.row}</row><rowOff>0</rowOff></from><ext cx="${a.cx}" cy="${a.cy}"/><graphicFrame><nvGraphicFramePr><cNvPr id="${a.id}" name="Chart ${a.id}"/><cNvGraphicFramePr/></nvGraphicFramePr><xfrm/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${a.id}"/></a:graphicData></a:graphic></graphicFrame><clientData/></oneCellAnchor>`,
    )
    .join('')}</wsDr>`;

  return { drawing, charts: [chart1, chart2, chart3, chart4, chart5, chart6] };
}

export function buildReportExcelFromModel(m: ReportModel): Uint8Array {
  const styles = new StyleRegistry();

  const S_TITLE = styles.style({ fontSize: 16, bold: true, fontColor: AZUL });
  const S_SUB = styles.style({ fontSize: 12, bold: true, fontColor: AZUL });
  const S_NOTE = styles.style({ italic: true, fontColor: '555555' });
  const S_NOTE_WRAP = styles.style({ wrap: true, vAlign: 'top' });
  const S_HEADER = styles.style({ bold: true, fontColor: 'FFFFFF', fill: AZUL, border: true, hAlign: 'center', vAlign: 'center', wrap: true });
  const S_BRAND = styles.style({ fontSize: 12, bold: true, fontColor: NARANJA });
  const S_COVER_TITLE = styles.style({ fontSize: 20, bold: true, fontColor: AZUL });
  const S_COVER_SUB = styles.style({ bold: true, fontColor: '555555' });
  const S_KEY = styles.style({ bold: true, fontColor: AZUL, vAlign: 'center' });
  const S_VAL = styles.style({ vAlign: 'center' });
  const S_BOLD = styles.style({ bold: true });

  const headerRow = (ws: SheetBuilder, row: number, cols: string[], start = 1) => {
    cols.forEach((c, i) => ws.setCell(row, start + i, c, S_HEADER));
    ws.setRowHeight(row, 34);
  };

  const titleBlock = (ws: SheetBuilder, text: string, sub?: string) => {
    ws.setCell(1, 1, text, S_TITLE);
    if (sub) ws.setCell(2, 1, sub, S_NOTE);
  };

  const put = (
    ws: SheetBuilder,
    row: number,
    col: number,
    v: CellValue,
    opts?: { fmt?: string; bold?: boolean; fill?: string; align?: 'left' | 'center' | 'right'; wrap?: boolean; isDate?: boolean },
  ) => {
    const val: CellValue = v === null || v === undefined ? '—' : v;
    const isNumLike = typeof val === 'number' || val instanceof Date;
    const s = styles.style({
      border: true,
      bold: opts?.bold,
      fill: opts?.fill,
      numFmt: isNumLike ? opts?.fmt : undefined,
      hAlign: opts?.align ?? (isNumLike ? 'right' : 'left'),
      vAlign: 'center',
      wrap: opts?.wrap,
    });
    ws.setCell(row, col, val, s, Boolean(opts?.isDate));
  };

  const putDateIso = (ws: SheetBuilder, row: number, col: number, iso: string | null | undefined) => {
    if (!iso) {
      put(ws, row, col, '—');
      return;
    }
    const s = styles.style({ border: true, numFmt: D_ONLY, hAlign: 'right', vAlign: 'center' });
    ws.setCell(row, col, isoDateToExcelSerial(iso), s);
  };

  // ---------- 1. Portada ----------
  const P = new SheetBuilder('Portada', { tabColor: NARANJA });
  P.setColWidths([30, 20, 18, 18, 18, 18, 18, 20]);
  P.setCell(1, 1, 'GLASSTECH S.A. · Gestión de Mantenimiento (GMM)', S_BRAND);
  P.setCell(2, 1, 'Reporte de mantenimiento y confiabilidad', S_COVER_TITLE);
  P.setCell(3, 1, 'Generado desde la aplicación GMM · todas las áreas con filtros y gráficos.', S_COVER_SUB);

  const datosDesc =
    m.simFallas > 0 || m.simPlanes > 0 || m.simWos > 0
      ? 'Datos actuales de la app GMM, incluidos los registros [SIM] existentes en el periodo.'
      : 'Datos registrados en la aplicación GMM.';
  const tagsDesc = m.hasDuplicateTags
    ? 'Los TAGs se usan tal como están registrados. Hay TAGs duplicados o incompletos pendientes de revisión por gerencia; no se corrigieron.'
    : 'Los TAGs se usan tal como están registrados en la aplicación.';

  const info: [string, string][] = [
    ['Periodo', `${fd(m.from)} al ${fd(m.to)}`],
    ['Áreas', 'Todas. Cada tabla trae la columna Área y filtros en los encabezados para elegir una, varias o todas.'],
    ['Generado', `${fmtDateTime(m.now)} (hora local)`],
    ['Datos', datosDesc],
    ['TAGs', tagsDesc],
  ];
  let r = 5;
  for (const [k, v] of info) {
    P.setCell(r, 1, k, S_KEY);
    P.setCell(r, 2, v, S_VAL);
    r += 1;
  }
  r += 1;
  P.setCell(r, 1, 'Indicadores del periodo (todas las áreas, igual que Reportes)', S_SUB);
  r += 1;
  const kpis: [string, number | null, string][] = [
    ['Fallas y hallazgos', m.global.fallas, '0'],
    ['MTTR (h hábiles)', m.global.mttr, H1],
    ['MTBF (h hábiles)', m.global.mtbf, H1],
    ['Respuesta Mantención (h hábiles)', m.global.resp, H1],
    ['Disponibilidad', m.global.disp === null ? null : m.global.disp / 100, PCT],
    ['Horas detenidas (hábiles)', m.global.down, H1],
    ['Costo fallas + OT (CLP)', m.global.cost, CLP],
    ['Repuestos consumidos (CLP, aparte)', m.global.rep, CLP],
  ];
  kpis.forEach(([k, v, fm], i) => {
    const col = 1 + i;
    P.setCell(r, col, k, S_HEADER);
    const valStyle = styles.style({
      fontSize: 14,
      bold: true,
      fontColor: AZUL,
      border: true,
      hAlign: 'center',
      vAlign: 'center',
      numFmt: v !== null ? fm : undefined,
    });
    P.setCell(r + 1, col, v === null ? '—' : v, valStyle);
  });
  P.setRowHeight(r, 32);
  r += 3;

  P.setCell(r, 1, 'Contenido', S_SUB);
  r += 1;
  const contenido: [string, string][] = [
    ['Resumen por área', 'Una fila por área: activos, fallas, detenciones, horas detenidas, MTTR, MTBF, disponibilidad, respuesta, costos y repuestos.'],
    ['Detalle por activo', 'Tabla Pareto de Reportes con la columna Área: fallas, % acumulado, detención, MTTR, MTBF, respuesta, costo y repuestos.'],
    ['Registro de fallas', 'Cada falla o hallazgo del periodo con área, TAG, tipo, severidad, estado, fechas, horas de detención, respuesta y costos.'],
    ['Preventivo', 'Cumplimiento por área, órdenes de trabajo preventivas del periodo y estado actual de los planes con su semáforo.'],
    ['Confiabilidad', `Introducción al análisis de confiabilidad: por área y por activo, MTBF, MTTR, disponibilidad, tasa de fallas, R(${T_MISION} h) y clasificación.`],
    ['Gráficos', 'Fallas por área, Pareto por activo, disponibilidad por área, MTBF y MTTR por área, costos por área y cumplimiento preventivo.'],
  ];
  for (const [k, v] of contenido) {
    P.setCell(r, 1, k, S_BOLD);
    P.setCell(r, 2, v, 0);
    P.merge(r, 2, r, 8);
    r += 1;
  }
  r += 1;

  P.setCell(r, 1, 'Cómo usar los filtros', S_SUB);
  r += 1;
  for (const t of [
    'En cada tabla, pulsa la flecha del encabezado «Área» y marca las áreas que quieres ver.',
    'Los filtros de Excel ocultan filas, pero no recalculan totales, % acumulado ni gráficos: esos valores corresponden siempre a todas las áreas.',
    'Los gráficos están solo en este Excel; la pantalla de Reportes de la app no cambia.',
  ]) {
    P.setCell(r, 1, `• ${t}`, 0);
    P.merge(r, 1, r, 8);
    r += 1;
  }
  r += 1;

  P.setCell(r, 1, 'Notas sobre los datos', S_SUB);
  r += 1;
  const notas: string[] = [
    `Todas las horas son hábiles según el horario de cada área. ${m.scheduleText} No se consideran feriados.`,
  ];
  if (m.primeraFalla) {
    notas.push(
      `La primera falla registrada en la app es del ${fmtDate(m.primeraFalla)}. Con un periodo más largo el MTBF sube si se reparten las mismas fallas en más horas hábiles.`,
    );
  }
  if (m.simFallas > 0 || m.simPlanes > 0 || m.simWos > 0) {
    const partesSim: string[] = [];
    if (m.simFallas > 0) partesSim.push(`${m.simFallas} de las ${m.fs.length} fallas y hallazgos son [SIM]`);
    if (m.simPlanes > 0) partesSim.push(`${m.simPlanes} de ${m.planRows.length} planes preventivos son [SIM]`);
    if (m.simWos > 0) partesSim.push(`${m.simWos} de ${m.prevWos.length} órdenes preventivas del periodo son [SIM]`);
    notas.push(`Datos de prueba incluidos: ${partesSim.join('; ')}.`);
  }
  if (m.detencionesAbiertas > 0) {
    notas.push(
      `Hay ${m.detencionesAbiertas} fallas con detención aún sin liberar: su detención se cuenta hasta la fecha de generación, igual que en Reportes.`,
    );
  }
  notas.push(
    'Los costos incluyen documentos asociados a fallas del periodo y a órdenes de trabajo con fecha dentro del periodo, sin duplicarse, igual que Reportes. El valor de repuestos consumidos del inventario se muestra aparte.',
  );
  if (m.unlinkedCosts.length > 0) {
    const listTxt = m.unlinkedCosts
      .map((c) => `${c.proveedor} N° ${c.numero} por ${clpText(Number(c.monto) || 0)}`)
      .join('; ');
    notas.push(`Documentos de costo del periodo sin falla ni OT asociada, que Reportes no suma: ${listTxt}.`);
  }
  notas.push('Las definiciones de cada indicador de confiabilidad y cuándo un dato no es confiable están al final de la hoja Confiabilidad.');

  for (const t of notas) {
    P.setCell(r, 1, `• ${t}`, S_NOTE_WRAP);
    P.merge(r, 1, r, 8);
    P.setRowHeight(r, 16 * (1 + Math.floor(t.length / 150)));
    r += 1;
  }
  P.fitToHeight = 1;

  // ---------- 2. Resumen por área ----------
  const S = new SheetBuilder('Resumen por área');
  titleBlock(S, 'Resumen por área', `Periodo ${fd(m.from)} a ${fd(m.to)} · todas las áreas · horas hábiles`);
  const colsS = [
    'Área', 'Activos', 'Activos con registros', 'Fallas y hallazgos', 'Fallas con detención',
    'Horas detenidas (h hábiles)', 'MTTR (h hábiles)', 'MTBF (h hábiles)', 'Disponibilidad',
    'Respuesta Mantención (h hábiles)', 'Costo fallas + OT (CLP)', 'Repuestos consumidos (CLP)',
    'Equipos con MTBF calculable',
  ];
  const fmS: (string | undefined)[] = [undefined, '0', '0', '0', '0', H1, H1, H1, PCT, H1, CLP, CLP, '0'];
  const hrS = 4;
  headerRow(S, hrS, colsS);
  r = hrS + 1;
  for (const a of m.areaRows) {
    const vals: CellValue[] = [
      a.area, a.activos, a.con_fallas, a.n, a.stops, a.down, a.mttr, a.mtbf,
      a.disp === null ? null : a.disp / 100, a.resp, a.cost, Math.round(a.rep), a.elig,
    ];
    vals.forEach((v, i) => put(S, r, i + 1, v, { fmt: fmS[i], align: i > 0 ? 'center' : undefined }));
    r += 1;
  }
  const lastS = Math.max(hrS, r - 1);
  S.autoFilterRef = `A${hrS}:${colLetter(colsS.length)}${lastS}`;
  const totS: CellValue[] = [
    'Total (todas las áreas)',
    m.areaRows.reduce((s, a) => s + a.activos, 0),
    m.global.activosConFallas,
    m.global.fallas,
    m.global.stops,
    m.global.down,
    m.global.mttr,
    m.global.mtbf,
    m.global.disp === null ? null : m.global.disp / 100,
    m.global.resp,
    m.global.cost,
    Math.round(m.global.rep),
    m.global.elegibles,
  ];
  totS.forEach((v, i) => put(S, r + 1, i + 1, v, { fmt: fmS[i], bold: true, fill: AZUL_CLARO, align: i > 0 ? 'center' : undefined }));
  S.setCell(r + 3, 1, 'El total de MTBF, MTTR y disponibilidad se calcula sobre todos los equipos, igual que los indicadores de Reportes; no es el promedio de las áreas. El MTBF de un área solo considera sus equipos con al menos 2 fallas con detención.', S_NOTE);
  S.setCell(r + 4, 1, 'Al filtrar por Área, la fila Total no cambia.', S_NOTE);
  S.setColWidths([22, 9, 12, 12, 12, 14, 11, 11, 13, 14, 15, 15, 13]);
  S.setFreeze(1, hrS);
  S.printTitleRows = `${hrS}:${hrS}`;

  // ---------- 3. Detalle por activo ----------
  const Da = new SheetBuilder('Detalle por activo');
  titleBlock(Da, 'Detalle por activo (Pareto de fallas y costos)', `Periodo ${fd(m.from)} a ${fd(m.to)} · activos con fallas o costos en el periodo · ordenado por cantidad de fallas`);
  const colsDa = [
    'Área', 'TAG', 'Equipo', 'Criticidad registrada', 'Fallas y hallazgos', '% del total', '% acumulado',
    'Fallas con detención', 'Detención (h hábiles)', 'MTTR (h hábiles)', 'MTBF (h hábiles)',
    'Respuesta (h hábiles)', 'Costo (CLP)', 'Repuestos (CLP)',
  ];
  const fmDa: (string | undefined)[] = [undefined, undefined, undefined, undefined, '0', PCT, PCT, '0', H1, H1, H1, H1, CLP, CLP];
  const hrDa = 4;
  headerRow(Da, hrDa, colsDa);
  r = hrDa + 1;
  let acc = 0;
  for (const x of m.assetRows) {
    acc += x.n;
    const a = x.a;
    const vals: CellValue[] = [
      x.area, a.tag || 'S/TAG', `${a.tipo} ${a.marca}`.trim(), a.criticidad || '—',
      x.n, x.n / m.totalN, acc / m.totalN, x.stops, x.down, x.mttr, x.mtbf, x.resp, x.cost, Math.round(x.rep),
    ];
    vals.forEach((v, i) => put(Da, r, i + 1, v, { fmt: fmDa[i] }));
    r += 1;
  }
  const lastDa = Math.max(hrDa, r - 1);
  Da.autoFilterRef = `A${hrDa}:${colLetter(colsDa.length)}${lastDa}`;
  Da.setCell(r + 1, 1, 'El % acumulado corresponde al orden de todas las áreas (Pareto general). Si filtras un área, el % sigue siendo sobre el total general.', S_NOTE);
  Da.setCell(r + 2, 1, 'MTBF: solo en equipos con al menos 2 fallas con detención en el periodo; si no, «—». «Criticidad registrada» es la del activo en la app.', S_NOTE);
  Da.setColWidths([14, 17, 26, 12, 11, 9, 10, 11, 12, 10, 10, 11, 13, 13]);
  Da.setFreeze(2, hrDa);
  Da.printTitleRows = `${hrDa}:${hrDa}`;

  // ---------- 4. Registro de fallas ----------
  const R = new SheetBuilder('Registro de fallas');
  titleBlock(R, 'Registro de fallas y hallazgos', `Periodo ${fd(m.from)} a ${fd(m.to)} · todas las áreas · horas hábiles`);
  const colsR = [
    'N°', 'Fecha reporte', 'Área', 'TAG', 'Equipo', 'Tipo', 'Severidad', 'Estado',
    'Detiene producción', 'Inicio detención', 'Liberación', 'Detención (h hábiles)',
    'Inicio solución', 'Respuesta (h hábiles)', 'Descripción',
    'Costo documentos (CLP)', 'Repuestos (CLP)', 'Dato de prueba',
  ];
  const fmR: (string | undefined)[] = [
    '0', DT, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, DT, DT, H1, DT, H1, undefined, CLP, CLP, undefined,
  ];
  const hrR = 4;
  headerRow(R, hrR, colsR);
  r = hrR + 1;
  const sortedFs = [...m.fs].sort((a, b) => a.numero - b.numero);
  for (const f of sortedFs) {
    const a = m.assetById.get(f.asset_id);
    const sim = f.descripcion.startsWith('[SIM]');
    const vals: CellValue[] = [
      f.numero,
      new Date(f.creado),
      m.areaLabel(f.asset_id),
      a?.tag || 'S/TAG',
      a ? `${a.tipo} ${a.marca}`.trim() : '—',
      f.tipo === 'hallazgo' ? 'Hallazgo' : 'Falla',
      f.severidad === 'urgente' ? 'Urgente' : 'Informativo',
      EST_F_LABELS[f.estado] ?? f.estado,
      f.detiene_produccion ? 'Sí' : 'No',
      f.inicio_detencion ? new Date(f.inicio_detencion) : '—',
      f.liberacion ? new Date(f.liberacion) : m.isStop(f) ? 'Sin liberar' : '—',
      m.isStop(f) ? m.downtimeOf(f) : 0,
      f.fecha_inicio_solucion ? new Date(f.fecha_inicio_solucion) : 'Sin iniciar',
      f.fecha_inicio_solucion ? m.responseOf(f) : '—',
      f.descripcion.replace(/\n/g, ' '),
      m.costByFail.get(f.id) ?? 0,
      Math.round(m.repFailOf(f.id)),
      sim ? 'Sí' : 'No',
    ];
    vals.forEach((v, i) =>
      put(R, r, i + 1, v, {
        fmt: fmR[i],
        wrap: i === 14,
        fill: i === 17 && sim ? 'FDE3CC' : undefined,
      }),
    );
    r += 1;
  }
  const lastR = Math.max(hrR, r - 1);
  R.autoFilterRef = `A${hrR}:${colLetter(colsR.length)}${lastR}`;
  R.setColWidths([6, 16, 12, 16, 24, 10, 12, 15, 11, 16, 16, 12, 16, 12, 60, 14, 12, 9]);
  R.setFreeze(3, hrR);
  R.printTitleRows = `${hrR}:${hrR}`;

  // ---------- 5. Preventivo ----------
  const V = new SheetBuilder('Preventivo');
  titleBlock(V, 'Mantenimiento preventivo', `Órdenes preventivas creadas entre ${fd(m.from)} y ${fd(m.to)} · estado de los planes al ${fmtDate(m.now)}`);
  V.setCell(4, 1, 'Cumplimiento por área', S_SUB);
  const colsV1 = [
    'Área', 'Planes', 'OT generadas', 'OT completadas', 'OT en curso', 'OT en espera',
    'OT pendientes', 'Planes vencidos (hoy)', '% cumplimiento (completadas / generadas)', 'Intervenciones imprevistas',
  ];
  const hrV1 = 5;
  headerRow(V, hrV1, colsV1);
  r = hrV1 + 1;
  for (const a of m.prevArea) {
    const vals: CellValue[] = [a.area, a.planes, a.gen, a.comp, a.curso, a.espera, a.pend, a.vencidos, a.cumpl, a.interv];
    vals.forEach((v, i) => put(V, r, i + 1, v, { fmt: i === 8 ? PCT : i > 0 ? '0' : undefined, align: i > 0 ? 'center' : undefined }));
    r += 1;
  }
  const gGen = m.prevArea.reduce((s, a) => s + a.gen, 0);
  const gComp = m.prevArea.reduce((s, a) => s + a.comp, 0);
  const totV: CellValue[] = [
    'Total',
    m.prevArea.reduce((s, a) => s + a.planes, 0),
    gGen,
    gComp,
    m.prevArea.reduce((s, a) => s + a.curso, 0),
    m.prevArea.reduce((s, a) => s + a.espera, 0),
    m.prevArea.reduce((s, a) => s + a.pend, 0),
    m.prevArea.reduce((s, a) => s + a.vencidos, 0),
    gGen ? gComp / gGen : null,
    m.prevArea.reduce((s, a) => s + a.interv, 0),
  ];
  totV.forEach((v, i) =>
    put(V, r, i + 1, v, {
      fmt: i === 8 ? PCT : i > 0 ? '0' : undefined,
      bold: true,
      fill: AZUL_CLARO,
      align: i > 0 ? 'center' : undefined,
    }),
  );
  r += 2;
  V.setCell(r, 1, 'Órdenes de trabajo preventivas del periodo', S_SUB);
  r += 1;
  const colsV2 = [
    'Área', 'TAG', 'Equipo', 'Plan', 'Descripción OT', 'Estado', 'Responsable',
    'Creada', 'Inicio', 'Término', 'Motivo espera', 'Costo documentos (CLP)', 'Repuestos (CLP)',
  ];
  const fmV2: (string | undefined)[] = [
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    DT, DT, DT, undefined, CLP, CLP,
  ];
  const hrV2 = r;
  headerRow(V, hrV2, colsV2);
  r += 1;
  for (const w of m.prevWos) {
    const a = m.assetById.get(w.asset_id);
    const p = w.plan_id ? m.planById.get(w.plan_id) : undefined;
    const vals: CellValue[] = [
      m.areaLabel(w.asset_id),
      a?.tag || 'S/TAG',
      a ? `${a.tipo} ${a.marca}`.trim() : '—',
      p ? p.nombre : '—',
      (w.descripcion || '').split('\n')[0],
      EST_OT_LABELS[w.estado] ?? w.estado,
      m.profileName(w.asignado_a),
      new Date(w.creado),
      w.inicio ? new Date(w.inicio) : '—',
      w.fin ? new Date(w.fin) : '—',
      w.motivo_espera || '—',
      m.costByWo.get(w.id) ?? 0,
      Math.round(m.repWoOf(w.id)),
    ];
    vals.forEach((v, i) =>
      put(V, r, i + 1, v, {
        fmt: fmV2[i],
        wrap: i === 3 || i === 4,
        fill: i === 5 && w.estado === 'en_espera' ? 'CFE2F3' : undefined,
      }),
    );
    r += 1;
  }
  let lastV2 = r - 1;
  if (!m.prevWos.length) {
    put(V, r, 1, 'Sin órdenes preventivas en el periodo');
    lastV2 = r;
    r += 1;
  }
  V.autoFilterRef = `A${hrV2}:${colLetter(colsV2.length)}${lastV2}`;
  r += 1;

  V.setCell(r, 1, `Planes preventivos: estado actual al ${fmtDate(m.now)}`, S_SUB);
  r += 1;
  const colsV3 = [
    'Área', 'TAG', 'Equipo', 'Plan', 'Frecuencia', 'Próxima fecha', 'Semáforo',
    'OT abierta', 'Responsable', 'OT generadas en periodo', 'OT completadas en periodo', 'Intervenciones imprevistas en periodo',
  ];
  const hrV3 = r;
  headerRow(V, hrV3, colsV3);
  r += 1;
  const sortedPlans = [...m.planRows].sort(
    (x, y) => x.area.localeCompare(y.area) || (x.a?.tag ?? '').localeCompare(y.a?.tag ?? ''),
  );
  for (const p of sortedPlans) {
    const a = p.a;
    const pp = p.p;
    put(V, r, 1, p.area);
    put(V, r, 2, a?.tag || 'S/TAG');
    put(V, r, 3, a ? `${a.tipo} ${a.marca}`.trim() : '—');
    put(V, r, 4, pp.nombre, { wrap: true });
    put(V, r, 5, p.freq);
    putDateIso(V, r, 6, pp.proxima_fecha);
    put(V, r, 7, p.sem, { fill: SEM_FILL[p.sem] });
    put(V, r, 8, p.ot ? EST_OT_LABELS[p.ot.estado] ?? p.ot.estado : 'Sin OT abierta');
    put(V, r, 9, m.profileName(pp.responsable));
    put(V, r, 10, p.gen, { fmt: '0' });
    put(V, r, 11, p.comp, { fmt: '0' });
    put(V, r, 12, p.interv.length, { fmt: '0' });
    r += 1;
  }
  r += 1;
  for (const t of [
    'Cumplimiento = OT preventivas completadas / OT preventivas generadas en el periodo. «—» si el área no generó órdenes.',
    'Semáforo igual que Planes: verde si faltan más de 15 días, amarillo desde 15 días antes, rojo si la fecha ya pasó, azul si la OT abierta está en espera. Los planes Imprevistos no tienen semáforo.',
    'Cada hoja admite un solo filtro de Excel: aquí el filtro está en la tabla de órdenes de trabajo.',
  ]) {
    V.setCell(r, 1, `• ${t}`, S_NOTE);
    r += 1;
  }
  V.setColWidths([14, 17, 24, 44, 40, 14, 18, 16, 16, 16, 18, 14, 12]);

  // ---------- 6. Confiabilidad ----------
  const C = new SheetBuilder('Confiabilidad');
  titleBlock(C, 'Confiabilidad: introducción al análisis', `Periodo ${fd(m.from)} a ${fd(m.to)} · horas hábiles · R(t) a ${T_MISION} h hábiles`);
  C.setCell(4, 1, 'Confiabilidad por área', S_SUB);
  const colsC1 = [
    'Área', 'Fallas y hallazgos', 'Fallas con detención', 'Equipos con MTBF calculable',
    'Horas de operación (h hábiles)', 'MTBF (h hábiles)', 'MTTR (h hábiles)', 'Disponibilidad',
    'Tasa de fallas λ (fallas/h)', `R(${T_MISION} h)`,
  ];
  const fmC1: (string | undefined)[] = [undefined, '0', '0', '0', H1, H1, H1, PCT, LAM_FMT, PCT, undefined];
  const hrC1 = 5;
  headerRow(C, hrC1, colsC1);
  C.setCell(hrC1, 11, 'Observación', S_HEADER);
  for (let cc = 12; cc <= 15; cc++) C.setCell(hrC1, cc, null, S_HEADER);
  C.merge(hrC1, 11, hrC1, 15);
  const S_BORDER_EMPTY = styles.style({ border: true });
  const S_BORDER_TOT = styles.style({ border: true, fill: AZUL_CLARO });
  r = hrC1 + 1;
  for (const a of m.relAreas) {
    const vals: CellValue[] = [
      a.area, a.n, a.stops, a.elegibles, a.oper, a.mtbf, a.mttr,
      a.disp === null ? null : a.disp / 100, a.lam, a.Rt, a.obs || '—',
    ];
    vals.forEach((v, i) => put(C, r, i + 1, v, { fmt: fmC1[i], wrap: i === 10 }));
    for (let cc = 12; cc <= 15; cc++) C.setCell(r, cc, null, S_BORDER_EMPTY);
    C.merge(r, 11, r, 15);
    C.setRowHeight(r, String(vals[10]).length > 60 ? 30 : 16);
    r += 1;
  }
  const totC1: CellValue[] = [
    'Total (todas las áreas)', m.global.fallas, m.global.stops, m.global.elegibles,
    m.global.operElig, m.global.mtbf, m.global.mttr,
    m.global.disp === null ? null : m.global.disp / 100, m.global.lam, m.global.Rt, '',
  ];
  totC1.forEach((v, i) => put(C, r, i + 1, v, { fmt: fmC1[i], bold: true, fill: AZUL_CLARO }));
  for (let cc = 12; cc <= 15; cc++) C.setCell(r, cc, null, S_BORDER_TOT);
  C.merge(r, 11, r, 15);
  r += 2;

  C.setCell(r, 1, 'Confiabilidad por activo', S_SUB);
  r += 1;
  const colsC2 = [
    'Área', 'TAG', 'Equipo', 'Criticidad registrada', 'Fallas y hallazgos', 'Fallas con detención',
    'Horas detenidas (h hábiles)', 'Horas de operación (h hábiles)', 'MTBF (h hábiles)', 'MTTR (h hábiles)',
    'Disponibilidad', 'Tasa de fallas λ (fallas/h)', `R(${T_MISION} h)`,
    'Clasificación por fallas y detención', 'Observación',
  ];
  const fmC2: (string | undefined)[] = [
    undefined, undefined, undefined, undefined, '0', '0', H1, H1, H1, H1, PCT, LAM_FMT, PCT, undefined, undefined,
  ];
  const hrC2 = r;
  headerRow(C, hrC2, colsC2);
  r += 1;
  const sortedRelAssets = [...m.relAssets].sort((x, y) => x.area.localeCompare(y.area) || y.n - x.n);
  for (const x of sortedRelAssets) {
    const a = x.a;
    const vals: CellValue[] = [
      x.area, a.tag || 'S/TAG', `${a.tipo} ${a.marca}`.trim(), a.criticidad || '—',
      x.n, x.stops, x.down, x.oper, x.mtbf, x.mttr,
      x.disp === null ? null : x.disp / 100, x.lam, x.Rt, x.clasif, x.obs || '—',
    ];
    vals.forEach((v, i) =>
      put(C, r, i + 1, v, {
        fmt: fmC2[i],
        wrap: i === 14,
        fill: i === 13 ? CLAS_FILL[x.clasif] : undefined,
        align: i === 13 ? 'center' : undefined,
      }),
    );
    r += 1;
  }
  const lastC2 = Math.max(hrC2, r - 1);
  C.autoFilterRef = `A${hrC2}:${colLetter(colsC2.length)}${lastC2}`;
  r += 1;

  C.setCell(r, 1, 'Clasificación (conteo de activos)', S_SUB);
  r += 1;
  headerRow(C, r, ['Clasificación', 'Activos', 'Criterio']);
  r += 1;
  const critTxt: Record<'Alta' | 'Media' | 'Baja', string> = {
    Alta: `${m.hiN} o más fallas Y detención de ${coma1(m.hiD)} h hábiles o más`,
    Media: `${m.hiN} o más fallas O detención de ${coma1(m.hiD)} h hábiles o más`,
    Baja: 'El resto de los activos con registros en el periodo',
  };
  for (const k of ['Alta', 'Media', 'Baja'] as const) {
    put(C, r, 1, k, { fill: CLAS_FILL[k], align: 'center' });
    put(C, r, 2, m.relAssets.filter((x) => x.clasif === k).length, { fmt: '0', align: 'center' });
    put(C, r, 3, critTxt[k]);
    r += 1;
  }
  r += 1;

  C.setCell(r, 1, 'Definiciones y cuándo un dato no es confiable', S_SUB);
  r += 1;
  const defs = [
    'MTBF (tiempo medio entre fallas): horas hábiles de operación del periodo (horas programadas menos horas detenidas) divididas por el número de fallas con detención. Igual que Reportes, solo se calcula en equipos con al menos 2 fallas con detención; en un área, solo con sus equipos que cumplen eso.',
    'MTTR (tiempo medio de reparación): promedio de horas hábiles entre el inicio de la detención y la liberación, en fallas con detención ya liberadas.',
    'Disponibilidad = MTBF / (MTBF + MTTR). Si falta el MTBF o el MTTR, se muestra «—».',
    'Tasa de fallas λ: fallas con detención por hora hábil de operación. Equivale a 1 / MTBF.',
    `R(${T_MISION} h): probabilidad estimada de que el equipo opere ${T_MISION} horas hábiles sin una falla con detención. Se calcula como R(t) = exp(−t / MTBF), suponiendo una tasa de fallas constante (sin desgaste creciente ni fallas de puesta en marcha). ${T_MISION} h hábiles equivalen a unos 4 meses de horario estándar, no a 30 días.`,
    'Horas de operación: horas hábiles programadas del periodo menos las horas hábiles detenidas, sumadas solo para los equipos con MTBF calculable.',
    `Clasificación por fallas y detención: cruza la cantidad de fallas y hallazgos con las horas detenidas. El umbral de detención (${coma1(m.hiD)} h) es la mediana de las horas detenidas de los activos que tuvieron detención en el periodo. Es una ayuda visual inicial y no reemplaza la criticidad registrada del activo.`,
    'Cuándo un dato no es confiable: con menos de 2 fallas con detención no se calcula el MTBF («—»). Con 2 a 4 fallas la estimación es solo orientativa, porque pocas fallas pueden cambiar mucho el resultado. Si hay detenciones aún sin liberar, las horas detenidas siguen creciendo y el MTBF puede bajar. Con pocos meses de historia, conviene revisar los indicadores a medida que se acumulen más registros.',
    'Los filtros de esta hoja están en la tabla por activo.',
  ];
  for (const t of defs) {
    C.setCell(r, 1, `• ${t}`, S_NOTE_WRAP);
    C.merge(r, 1, r, 15);
    C.setRowHeight(r, 15 * (1 + Math.floor(t.length / 230)));
    r += 1;
  }
  C.setColWidths([14, 17, 24, 12, 11, 11, 13, 14, 11, 11, 12, 13, 10, 16, 48]);

  // ---------- 7. Gráficos & 8. Datos gráficos ----------
  const G = new SheetBuilder('Gráficos');
  G.zoomScale = 90;
  G.fitToHeight = 1;
  G.hasDrawing = true;
  G.setCell(
    52,
    1,
    'Los gráficos muestran todas las áreas para compararlas. Las áreas sin dato (por ejemplo, sin MTBF o disponibilidad calculable, o sin órdenes preventivas) quedan sin barra. Los datos de los gráficos están en la hoja «Datos gráficos».',
    S_NOTE,
  );

  const DG = new SheetBuilder('Datos gráficos', { hidden: true, showGridLines: true });
  const S_DG_CLP = styles.style({ numFmt: CLP });
  DG.setCell(1, 20, 'Datos de los gráficos (todas las áreas)', S_SUB);
  DG.setCell(2, 20, 'Área', 0);
  const dgHeads = [
    'Fallas y hallazgos', 'Disponibilidad (%)', 'MTBF (h hábiles)', 'MTTR (h hábiles)',
    'Costo (CLP)', 'Repuestos (CLP)', 'Cumplimiento preventivo (%)',
  ];
  dgHeads.forEach((h, i) => DG.setCell(2, 21 + i, h, 0));
  const prevByArea = new Map(m.prevArea.map((p) => [p.area, p]));
  if (m.areaRows.length) {
    m.areaRows.forEach((a, i) => {
      const rr = 3 + i;
      DG.setCell(rr, 20, a.area, 0);
      DG.setCell(rr, 21, a.n, 0);
      if (a.disp !== null) DG.setCell(rr, 22, round1(a.disp), 0);
      if (a.mtbf !== null) DG.setCell(rr, 23, round1(a.mtbf), 0);
      if (a.mttr !== null) DG.setCell(rr, 24, round1(a.mttr), 0);
      DG.setCell(rr, 25, a.cost, S_DG_CLP);
      DG.setCell(rr, 26, Math.round(a.rep), S_DG_CLP);
      const pa = prevByArea.get(a.area);
      if (pa && pa.cumpl !== null) DG.setCell(rr, 27, round1(pa.cumpl * 100), 0);
    });
  } else {
    DG.setCell(3, 20, 'Sin áreas', 0);
    DG.setCell(3, 21, 0, 0);
  }

  const top = m.assetRows.slice(0, 12);
  DG.setCell(17, 20, 'Activo', 0);
  DG.setCell(17, 21, 'Fallas y hallazgos', 0);
  DG.setCell(17, 22, '% acumulado', 0);
  if (top.length) {
    let accTop = 0;
    top.forEach((x, i) => {
      accTop += x.n;
      const rr = 18 + i;
      DG.setCell(rr, 20, `${x.a.tag || 'S/TAG'} (${x.area})`, 0);
      DG.setCell(rr, 21, x.n, 0);
      DG.setCell(rr, 22, round1((accTop / m.totalN) * 100), 0);
    });
  } else {
    DG.setCell(18, 20, 'Sin datos', 0);
    DG.setCell(18, 21, 0, 0);
    DG.setCell(18, 22, 0, 0);
  }
  DG.setColWidth(20, 30);
  for (let c = 21; c <= 27; c++) DG.setColWidth(c, 16);

  const sheets = [P, S, Da, R, V, C, G, DG];
  const { drawing, charts } = buildChartsXml(m.areaRows.length, top.length);

  // ---------- Workbook & Relationships ----------
  const definedNames: string[] = [];
  sheets.forEach((ws, idx) => {
    if (ws.autoFilterRef) {
      const [a, b] = ws.autoFilterRef.split(':');
      const absRef = (ref: string) => {
        const match = /^([A-Z]+)(\d+)$/.exec(ref);
        return match ? `$${match[1]}$${match[2]}` : ref;
      };
      definedNames.push(
        `<definedName name="_xlnm._FilterDatabase" localSheetId="${idx}" hidden="1">'${escXml(ws.name)}'!${absRef(a)}:${absRef(b)}</definedName>`,
      );
    }
    if (ws.printTitleRows) {
      const [r1, r2] = ws.printTitleRows.split(':');
      definedNames.push(
        `<definedName name="_xlnm.Print_Titles" localSheetId="${idx}">'${escXml(ws.name)}'!$${r1}:$${r2}</definedName>`,
      );
    }
  });

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><workbookPr/><bookViews><workbookView visibility="visible" minimized="0" showHorizontalScroll="1" showVerticalScroll="1" showSheetTabs="1" tabRatio="600" firstSheet="0" activeTab="0" autoFilterDateGrouping="1"/></bookViews><sheets>${sheets
    .map(
      (ws, i) =>
        `<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${escXml(ws.name)}" sheetId="${i + 1}" state="${ws.hidden ? 'hidden' : 'visible'}" r:id="rId${i + 1}"/>`,
    )
    .join('')}</sheets><definedNames>${definedNames.join('')}</definedNames><calcPr calcId="124519" fullCalcOnLoad="1"/></workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
    .map(
      (_, i) =>
        `<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet${i + 1}.xml" Id="rId${i + 1}"/>`,
    )
    .join('')}<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" Id="rId${sheets.length + 1}"/></Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml" Id="rId1"/><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml" Id="rId2"/><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml" Id="rId3"/></Relationships>`;

  const sheet7RelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="/xl/drawings/drawing1.xml" Id="rId1"/></Relationships>`;

  const drawing1RelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${charts
    .map(
      (_, i) =>
        `<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="/xl/charts/chart${i + 1}.xml" Id="rId${i + 1}"/>`,
    )
    .join('')}</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('')}<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>${charts
    .map(
      (_, i) =>
        `<Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
    )
    .join('')}</Types>`;

  const isoNow = m.now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>GMM · Glasstech</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:modified></cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>GMM · Glasstech Maintenance Manager</Application></Properties>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypesXml),
    '_rels/.rels': strToU8(rootRelsXml),
    'docProps/core.xml': strToU8(coreXml),
    'docProps/app.xml': strToU8(appXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
    'xl/styles.xml': strToU8(styles.toXml()),
    'xl/worksheets/_rels/sheet7.xml.rels': strToU8(sheet7RelsXml),
    'xl/drawings/drawing1.xml': strToU8(drawing),
    'xl/drawings/_rels/drawing1.xml.rels': strToU8(drawing1RelsXml),
  };

  sheets.forEach((ws, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(ws.toXml());
  });
  charts.forEach((xml, i) => {
    files[`xl/charts/chart${i + 1}.xml`] = strToU8(xml);
  });

  return zipSync(files, { level: 6 });
}

export function buildReportExcelBytes(input: ReportInput): Uint8Array {
  return buildReportExcelFromModel(computeReportModel(input));
}

export function downloadReportExcel(input: ReportInput): void {
  const bytes = buildReportExcelBytes(input);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), {
    href: url,
    download: `Reporte_GMM_${input.from}_${input.to}.xlsx`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
