const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_DATA_URL_LENGTH = 120_000;
const LOGO_SIZE = 192;
const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export function isCompanyLogoDataUrl(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= MAX_DATA_URL_LENGTH
    && /^data:image\/(?:webp|png);base64,[A-Za-z0-9+/]+=*$/.test(value);
}

export async function prepareCompanyLogo(file: File): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error("Escolha uma imagem PNG, JPG ou WebP.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("A imagem deve ter no máximo 5 MB.");
  }

  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = LOGO_SIZE;
    canvas.height = LOGO_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Não foi possível processar a imagem.");

    const scale = Math.min(LOGO_SIZE / bitmap.width, LOGO_SIZE / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    context.drawImage(bitmap, (LOGO_SIZE - width) / 2, (LOGO_SIZE - height) / 2, width, height);

    const dataUrl = canvas.toDataURL("image/webp", 0.82);
    if (!isCompanyLogoDataUrl(dataUrl)) {
      throw new Error("A logo ficou grande demais. Escolha uma imagem mais simples.");
    }
    return dataUrl;
  } finally {
    bitmap.close();
  }
}
