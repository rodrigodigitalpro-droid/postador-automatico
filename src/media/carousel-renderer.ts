// src/media/carousel-renderer.ts
//
// Rasterização HTML -> PNG dos slides de carrossel via navegador headless
// (Playwright/chromium). Caminho PREMIUM OPCIONAL — o chamador deve gated por
// env e cair graciosamente no render Pillow em QUALQUER erro.
//
// Notas de design:
//   - LAZY IMPORT do Playwright DENTRO da função (nunca no topo do módulo) para
//     que build/test não exijam Playwright instalado. A ausência do pacote vira
//     um erro capturável pelo chamador (fallback gracioso).
//   - Reutiliza UMA única instância de browser para todos os slides.
//   - Aguarda `document.fonts.ready` antes do screenshot para a fonte web (Inter)
//     renderizar de fato.
//   - CAROUSEL_CHROME_PATH (opcional) aponta o executável do Chrome — útil em
//     dev/Windows. Sem ela, usa o chromium empacotado do Playwright.

import {
  buildSlideDocuments,
  FORMAT_DIMENSIONS,
  type CarouselSpec,
} from "./carousel-html.js";

/**
 * Rasteriza cada slide de `spec` para um Buffer PNG, na ordem
 * (capa, conteúdos..., CTA), no tamanho EXATO do formato.
 *
 * @throws Erro se o Playwright não estiver instalado, em timeout, ou qualquer
 *   falha de navegador. O chamador deve capturar e cair no fallback Pillow.
 */
export async function renderCarouselSlidesToPng(
  spec: CarouselSpec
): Promise<Buffer[]> {
  const documents = buildSlideDocuments(spec);
  const { width, height } = FORMAT_DIMENSIONS[spec.format ?? "4:5"];

  // Lazy import: nunca no topo do módulo (build/test não exigem Playwright).
  const { chromium } = await import("playwright");

  const executablePath = process.env.CAROUSEL_CHROME_PATH;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  try {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    try {
      const buffers: Buffer[] = [];
      for (const html of documents) {
        const page = await context.newPage();
        try {
          await page.setViewportSize({ width, height });
          await page.setContent(html, { waitUntil: "networkidle" });
          // Garante que a fonte web (Inter) carregou antes do screenshot.
          // `document` é o do contexto do navegador (não do Node); cast para
          // evitar exigir a lib DOM no tsconfig do projeto.
          await page.evaluate(
            "document.fonts ? document.fonts.ready : Promise.resolve()"
          );
          const shot = await page.screenshot({ type: "png" });
          buffers.push(Buffer.from(shot));
        } finally {
          await page.close();
        }
      }
      return buffers;
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
