import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../i18n";
import { resolveSrc } from "../media";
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
function BannerVideo({ src, poster, className }: { src: string; poster?: string; className: string }) {
  const isKinescope = /kinescope\.io/i.test(src) && !/\.mp4(\?|#|$)/i.test(src);
  // Пропорции ролика: узнав их, задаём iframe точное соотношение сторон и
  // растягиваем «в ширину» с центровкой — иначе плеер рисует ролик
  // в собственном размере у края контейнера.
  const [ar, setAr] = useState<string | null>(null);
  const kinescopeId = isKinescope ? src.match(/kinescope\.io\/(?:embed\/)?([A-Za-z0-9]+)/i)?.[1] : undefined;

  useEffect(() => {
    if (!kinescopeId) return;
    let dead = false;
    // Пропорции ролика узнаём по постеру: он публичный
    // (kinescope.io/{id}/poster/sm.jpg), а naturalWidth/naturalHeight у <img>
    // читаются без CORS. Постер — кадр ролика, соотношение сторон то же.
    const img = new Image();
    img.onload = () => {
      if (!dead && img.naturalWidth > 0 && img.naturalHeight > 0) {
        setAr(`${img.naturalWidth} / ${img.naturalHeight}`);
      }
    };
    img.onerror = () => {
      /* постера нет — остаётся обычная растяжка iframe на контейнер */
    };
    img.src = `https://kinescope.io/${kinescopeId}/poster/sm.jpg`;
    return () => {
      dead = true;
      img.onload = null;
      img.onerror = null;
    };
  }, [kinescopeId]);

  if (isKinescope) {
    // background=1: плеер заполняет контейнер (cover) — ширина занята целиком,
    // кроп по вертикали; без него плеер рисует ролик в собственном размере
    // у края контейнера. controls=0+title=0 убирают интерфейс плеера.
    const embed = kinescopeId
      ? `https://kinescope.io/embed/${kinescopeId}?autoplay=1&muted=1&loop=1&background=1&controls=0&playsinline=1&preload=1&title=0`
      : src;
    return (
      <iframe
        className={className}
        src={embed}
        allow="autoplay; encrypted-media"
        title="Banner video"
        tabIndex={-1}
        style={
          ar
            ? {
                // cover по известным пропорциям: ширина — вся, высота по кадру,
                // кроп центрирован; iframe совпадает с кадром, плеер не леттербоксит
                width: "auto",
                height: "auto",
                aspectRatio: ar,
                minWidth: "100%",
                minHeight: "100%",
                left: "50%",
                top: "50%",
                translate: "-50% -50%",
              }
            : undefined
        }
      />
    );
  }
  return <video className={className} src={src} poster={poster || undefined} autoPlay muted loop playsInline />;
}

export function Banner({ data, variant }: BannerProps) {
  const { loc } = useI18n();
  const video = (data.video ?? "").trim();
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
          <BannerVideo src={video} poster={img || undefined} className="banner-media" />
        ) : (
          <div className="banner-media" style={{ backgroundImage: `url(${img})` }} />
        )}
        {copy}
      </>
    ) : (
      <>
        {video ? (
          <BannerVideo src={video} poster={img || undefined} className="banner-bg" />
        ) : img ? (
          <div className="banner-bg" style={{ backgroundImage: `url(${img})` }} />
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
