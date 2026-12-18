import type { VercelRequest, VercelResponse } from "@vercel/node";

/**
 * Пропорции ролика Kinescope по его публичному HLS-манифесту.
 *
 * Баннер растягивает видео «на всю ширину» (cover), и для этого нужно
 * знать соотношение сторон ролика. Сам манифест
 * (`https://kinescope.io/{id}/master.m3u8`) публичный, но отдаётся без
 * CORS-заголовков — из браузера его не прочитать, поэтому читаем на сервере.
 * Берём максимальное RESOLUTION из плейлиста (самое качественное представление).
 *
 * Ответ кэшируется на сутки: пропорции загруженного ролика не меняются.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const id = String(req.query.id ?? "").trim();
  if (!/^[A-Za-z0-9]+$/.test(id)) {
    return res.status(400).json({ error: "bad id" });
  }

  try {
    const r = await fetch(`https://kinescope.io/${id}/master.m3u8`);
    if (!r.ok) throw new Error(`manifest ${r.status}`);
    const text = await r.text();
    const resols = [...text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ] as [number, number]);
    if (resols.length === 0) throw new Error("no RESOLUTION in manifest");

    // самое качественное представление = максимальная площадь кадра
    const [w, h] = resols.reduce((a, b) => (a[0] * a[1] >= b[0] * b[1] ? a : b));
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.status(200).json({ w, h });
  } catch {
    return res.status(502).json({ error: "kinescope manifest unavailable" });
  }
}
