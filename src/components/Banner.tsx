import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../i18n";
import { resolveSrc } from "../media";
import { defaultSite } from "../defaults";
import type { BannerData } from "../types";
import { FaceMark } from "./FaceMark";

type BannerProps = {
  data: BannerData;
  variant: "rail" | "hero";
};

/**
 * Фон баннера из ссылки на ролик:
 *  - Kinescope (kinescope.io/ID) — их embed в background-режиме:
 *    без интерфейса плеера, muted, autoplay, loop;
 *  - прямой файл (.mp4/.webm или любой другой URL) — обычный <video>.
 */

type VideoAlign = "top" | "center" | "bottom";

/** Позиция iframe внутри обёртки: к выбранной грани, кроп у противоположной. */
function alignStyle(align: VideoAlign): Record<string, string> {
  if (align === "bottom") return { top: "auto", bottom: "0", translate: "-50% 0" };
  if (align === "center") return { top: "50%", translate: "-50% -50%" };
  return { top: "0", translate: "-50% 0" };
}

/**
 * Вертикальная позиция КАРТИНКИ/видео обложки по настройке выравнивания.
 * Одно значение живёт в CSS-переменной --banner-pos и работает и на
 * компьютере (центр по X), и на мобиле (там баннер обрезан слева → X = 100%).
 */
function alignPos(align: VideoAlign | undefined): string {
  return align === "center" ? "50%" : align === "bottom" ? "100%" : "0%";
}

function BannerVideo({
  src,
  poster,
  className,
  align = "top",
}: {
  src: string;
  poster?: string;
  className: string;
  align?: VideoAlign;
}) {
  // Поле принимает три формата: код встраивания <iframe … width=… height=…>,
  // ссылку на embed и просто ссылку на ролик. Достаём URL и размер кадра —
  // по нему iframe растягивается ровно на ширину баннера без лишнего зума.
  let url = src.trim();
  const iframeTag = url.match(/<iframe[^>]*\ssrc\s*=\s*"(https?:[^"]+)"[^>]*>/i);
  // размеры кадра берём из атрибутов embed-кода (в URL их нет)
  let dims = [src.match(/\swidth\s*=\s*["']?(\d+)/i), src.match(/\sheight\s*=\s*["']?(\d+)/i)].map((m) =>
    m ? Number(m[1]) : 0,
  );
  let hasDims = dims[0] > 0 && dims[1] > 0;
  if (iframeTag) url = iframeTag[1];

  // Если из базы/кэша пришла «голая» ссылка без размеров на тот же ролик,
  // что и в заводском embed-коде — берём пропорции из него.
  const videoId = url.match(/kinescope\.io\/(?:embed\/)?([A-Za-z0-9]+)/i)?.[1];
  const defaultVideo = defaultSite.banner.video ?? "";
  const defaultId = defaultVideo.match(/kinescope\.io\/(?:embed\/)?([A-Za-z0-9]+)/i)?.[1];
  if (!hasDims && videoId && defaultId && videoId === defaultId) {
    const dd = [defaultVideo.match(/\swidth\s*=\s*["']?(\d+)/i), defaultVideo.match(/\sheight\s*=\s*["']?(\d+)/i)].map(
      (m) => (m ? Number(m[1]) : 0),
    );
    if (dd[0] > 0 && dd[1] > 0) {
      dims = dd;
      hasDims = true;
    }
  }

  const isKinescope = /kinescope\.io/i.test(url) && !/\.mp4(\?|#|$)/i.test(url);
  if (isKinescope) {
    // background=1 + controls=0: плеер без интерфейса, muted, autoplay, loop.
    // Зная пропорции кадра, задаём iframe точный aspect-ratio и растягиваем
    // «в ширину» с центрированным кропом — без лишнего зума и леттербокса.
    const embed = url.replace(/kinescope\.io\/(embed\/)?/i, "kinescope.io/embed/") +
      (url.includes("?") ? "&" : "?") +
      "autoplay=1&muted=1&loop=1&background=1&controls=0&playsinline=1&preload=1&title=0";
    const style = hasDims
      ? {
          position: "absolute" as const,
          left: "50%",
          ...alignStyle(align),
          width: "auto",
          height: "auto",
          minWidth: "100%",
          minHeight: "100%",
          maxWidth: "none",
          aspectRatio: `${dims[0]} / ${dims[1]}`,
        }
      : undefined;
    return (
      <div className={`${className} banner-video-clip`}>
        <iframe
          className="banner-video-frame"
          src={embed}
          allow="autoplay; encrypted-media"
          title="Banner video"
          tabIndex={-1}
          style={style}
        />
      </div>
    );
  }
  return (
    <video
      className={className}
      src={url}
      poster={poster || undefined}
      autoPlay
      muted
      loop
      playsInline
      style={{ ["--banner-pos" as string]: alignPos(align) } as CSSProperties}
    />
  );
}

export function Banner({ data, variant }: BannerProps) {
  const { loc } = useI18n();
  // Ролик включается тумблером в панели: пока он выключен, поле video
  // (даже заполненное) не трогает баннер — показывается картинка обложки.
  const videoAlign = data.videoAlign ?? "top";
  const video = data.videoEnabled === true ? (data.video ?? "").trim() : "";
  // подпись (бренд / заголовок / CTA) показывается только явно: по умолчанию скрыта
  const showCopy = data.copyVisible === true;
  const blank =
    !data.image &&
    !video &&
    (!showCopy ||
      (!data.brand?.en &&
        !data.brand?.ru &&
        !data.title?.en &&
        !data.title?.ru &&
        !data.cta?.en &&
        !data.cta?.ru));
  if (blank) return null;
  const img = resolveSrc(data.image);
  const copy = showCopy ? (
    <div className="banner-copy">
      <div className="banner-brand">
        <FaceMark />
        <span>{loc(data.brand)}</span>
      </div>
      <p className="banner-title">
        {loc(data.title)
          .split("\n")
          .map((line) => (
            <span key={line}>
              {line}
              <br />
            </span>
          ))}
      </p>
      <p className="banner-cta">{loc(data.cta)}</p>
      <div className="banner-rule" />
    </div>
  ) : null;

  const className = `banner banner--${variant}`;

  const body =
    variant === "hero" ? (
      <>
        {video ? (
          <BannerVideo src={video} poster={img || undefined} className="banner-media" align={videoAlign} />
        ) : (
          <div
            className="banner-media"
            style={{ backgroundImage: `url(${img})`, ["--banner-pos" as string]: alignPos(videoAlign) } as CSSProperties}
          />
        )}
        {copy}
      </>
    ) : (
      <>
        {video ? (
          <BannerVideo src={video} poster={img || undefined} className="banner-bg" align={videoAlign} />
        ) : img ? (
          <div
            className="banner-bg"
            style={{ backgroundImage: `url(${img})`, ["--banner-pos" as string]: alignPos(videoAlign) } as CSSProperties}
          />
        ) : null}
        {copy}
      </>
    );

  if (data.url) {
    const external = /^https?:|mailto:/i.test(data.url);
    if (external) {
      return (
        <a className={className} href={data.url} target="_blank" rel="noreferrer">
          {body}
        </a>
      );
    }
    return (
      <Link className={className} to={data.url}>
        {body}
      </Link>
    );
  }

  return (
    <div className={className}>
      {body}
    </div>
  );
}
