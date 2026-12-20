import * as XLSX from 'xlsx';
import { AssistantAttachment } from '../types/finance';

export const MAX_ATTACHMENTS = 10;
export const MAX_FILE_BYTES = 3_000_000; // Per-file cap so base64 fits within Vercel 4.5MB payload limit
export const MAX_BATCH_BYTES = 2_600_000; // Max raw payload per API batch request

const TEXT_EXTENSIONS = new Set(['csv', 'txt', 'ofx', 'qif', 'json', 'tsv']);
const EXCEL_EXTENSIONS = new Set(['xlsx', 'xls']);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']);

function getExtension(filename: string): string {
  const parts = filename.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Não foi possível ler o arquivo "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Não foi possível ler o arquivo "${file.name}".`));
    reader.readAsText(file, 'utf-8');
  });
}

function inferImageMimeFromName(filename: string): string {
  const ext = getExtension(filename);
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'heic') return 'image/heic';
  if (ext === 'heif') return 'image/heif';
  return 'image/jpeg';
}

async function compressImageIfNeeded(
  file: File
): Promise<{ base64: string; mimeType: string; sizeBytes: number }> {
  const mime = (file.type || inferImageMimeFromName(file.name)).toLowerCase();
  const compressible =
    mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/png' || mime === 'image/webp';

  if (!compressible || file.size <= 220_000) {
    const base64 = await readFileAsBase64(file);
    return {
      base64,
      mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime,
      sizeBytes: file.size,
    };
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1280;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Falha ao processar imagem.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.75);
        URL.revokeObjectURL(url);
        const base64 = dataUrl.split(',')[1] || '';
        const approxBytes = Math.round((base64.length * 3) / 4);
        resolve({
          base64,
          mimeType: 'image/jpeg',
          sizeBytes: approxBytes,
        });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Não foi possível carregar a imagem "${file.name}".`));
    };
    img.src = url;
  });
}

export async function processSelectedFile(file: File): Promise<AssistantAttachment> {
  const ext = getExtension(file.name);
  const mime = file.type.toLowerCase();
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // 1. Excel spreadsheets -> convert to clean CSV text
  if (EXCEL_EXTENSIONS.has(ext) || mime.includes('spreadsheetml') || mime.includes('ms-excel')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const chunks: string[] = [];
    for (const sheetName of workbook.SheetNames.slice(0, 5)) {
      const sheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
      if (csv.trim()) {
        chunks.push(`--- Aba: ${sheetName} ---\n${csv}`);
      }
    }
    const textData = chunks.join('\n\n').slice(0, 110_000);
    if (!textData.trim()) {
      throw new Error(`A planilha "${file.name}" está vazia.`);
    }
    return {
      id,
      name: file.name,
      mimeType: 'text/csv',
      kind: 'text',
      data: textData,
      sizeBytes: new Blob([textData]).size,
    };
  }

  // 2. Text-based files (CSV, OFX, TXT, JSON)
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/')) {
    const textData = (await readFileAsText(file)).slice(0, 110_000);
    if (!textData.trim()) {
      throw new Error(`O arquivo "${file.name}" está vazio.`);
    }
    return {
      id,
      name: file.name,
      mimeType: 'text/plain',
      kind: 'text',
      data: textData,
      sizeBytes: new Blob([textData]).size,
    };
  }

  // 3. PDF documents
  if (ext === 'pdf' || mime === 'application/pdf') {
    if (file.size > MAX_FILE_BYTES) {
      throw new Error(
        `O PDF "${file.name}" é maior que 3 MB. Envie um PDF menor ou dividido por página.`
      );
    }
    const base64 = await readFileAsBase64(file);
    return {
      id,
      name: file.name,
      mimeType: 'application/pdf',
      kind: 'binary',
      data: base64,
      sizeBytes: file.size,
    };
  }

  // 4. Photos & Images
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
    const processed = await compressImageIfNeeded(file);
    if (processed.sizeBytes > MAX_FILE_BYTES) {
      throw new Error(`A imagem "${file.name}" excedeu o limite de 3 MB.`);
    }
    return {
      id,
      name: file.name,
      mimeType: processed.mimeType,
      kind: 'binary',
      data: processed.base64,
      sizeBytes: processed.sizeBytes,
    };
  }

  throw new Error(
    `Formato não suportado para "${file.name}". Use PDF, fotos (JPG, PNG, WEBP) ou planilhas/arquivos (XLSX, CSV, OFX, TXT).`
  );
}

export function splitAttachmentsIntoBatches(
  items: AssistantAttachment[],
  maxBatchBytes: number = MAX_BATCH_BYTES
): AssistantAttachment[][] {
  if (items.length === 0) return [];

  const batches: AssistantAttachment[][] = [];
  let currentBatch: AssistantAttachment[] = [];
  let currentBytes = 0;

  for (const item of items) {
    // Isolate each binary PDF in its own batch so multi-page invoices don't compete for latency/output tokens
    if (item.kind === 'binary' && item.mimeType === 'application/pdf') {
      if (currentBatch.length > 0) {
        batches.push(currentBatch);
        currentBatch = [];
        currentBytes = 0;
      }
      batches.push([item]);
      continue;
    }

    if (currentBatch.length > 0 && currentBytes + item.sizeBytes > maxBatchBytes) {
      batches.push(currentBatch);
      currentBatch = [item];
      currentBytes = item.sizeBytes;
    } else {
      currentBatch.push(item);
      currentBytes += item.sizeBytes;
    }
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  return batches;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
