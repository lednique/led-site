import { useEffect, useState, type CSSProperties } from "react";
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
 * Значения живут в CSS-переменных --banner-pos (компьютер) и --banner-pos-m
 * (телефон, до 799px) — выравнивания настраиваются независимо.
 */
function alignPos(align: VideoAlign | undefined): string {
  return align === "center" ? "50%" : align === "bottom" ? "100%" : "0%";
}

/** Пара CSS-переменных выравнивания для одного элемента (компьютер + телефон). */
function posVars(desktop: VideoAlign, mobile: VideoAlign): CSSProperties {
  return {
    ["--banner-pos" as string]: alignPos(desktop),
    ["--banner-pos-m" as string]: alignPos(mobile),
  } as CSSProperties;
}

/** Мобильная раскладка: тот же брейкпоинт, что и в CSS (до 799px). */
function useMobile(): boolean {
  const [mobile, setMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 799px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 799px)");
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  return mobile;
}

function BannerVideo({
  src,
  poster,
  className,
  align = "top",
  alignMobile,
}: {
  src: string;
  poster?: string;
  className: string;
  align?: VideoAlign;
  /** Выравнивание на телефоне (до 799px); не задано — как align. */
  alignMobile?: VideoAlign;
}) {
  const mobile = useMobile();
  const activeAlign = mobile ? (alignMobile ?? align) : align;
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
          ...alignStyle(activeAlign),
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
      style={posVars(align, alignMobile ?? align)}
    />
  );
}

export function Banner({ data, variant }: BannerProps) {
  const { loc } = useI18n();
  // Ролик включается тумблером в панели: пока он выключен, поле video
  // (даже заполненное) не трогает баннер — показывается картинка обложки.
  // Выравнивание обложки: компьютер и телефон настраиваются отдельно,
  // мобильное по умолчанию наследует компьютерное.
  const alignDesk = data.videoAlign ?? "top";
  const alignMob = data.videoAlignMobile ?? alignDesk;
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
          <BannerVideo src={video} poster={img || undefined} className="banner-media" align={alignDesk} alignMobile={alignMob} />
        ) : (
          <div
            className="banner-media"
            style={{ backgroundImage: `url(${img})`, ...posVars(alignDesk, alignMob) }}
          />
        )}
        {copy}
      </>
    ) : (
      <>
        {video ? (
          <BannerVideo src={video} poster={img || undefined} className="banner-bg" align={alignDesk} alignMobile={alignMob} />
        ) : img ? (
          <div
            className="banner-bg"
            style={{ backgroundImage: `url(${img})`, ...posVars(alignDesk, alignMob) }}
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
