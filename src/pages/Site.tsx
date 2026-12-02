import { useEffect, useState } from "react";
import { Link, useLocation, useMatch, useNavigate, useParams } from "react-router-dom";
import { Banner } from "../components/Banner";
import { SiteLoader } from "../components/Loader";
import { MenuPanel } from "../components/MenuPanel";
import { Sidebar } from "../components/Sidebar";
import { Stage } from "../components/Stage";
import { Snowfall } from "../components/Snowfall";
import { PORTFOLIO_ABOUT_URL, PORTFOLIO_URL, MENU_PAGES, pageLabel } from "../defaults";
import { useI18n } from "../i18n";
import { resolveSrc } from "../media";
import { privacyPublication } from "../privacy";
import { useRegion } from "../region";
import { hasSiteContent, retrySiteLoad, useSite, useSiteReady, useSyncState, visiblePublications } from "../store";
import type { Localized, MenuPageKey, PageContent, Publication } from "../types";

const MENU_KEYS = new Set<string>(MENU_PAGES.map((p) => p.key));

/** Включён ли снег: выбор посетителя храним в localStorage (по умолчанию включён). */
function readSnowOn(): boolean {
  try {
    return localStorage.getItem("led-snow") !== "off";
  } catch {
    return true;
  }
}

/** Превращаем содержимое страницы меню в объект, пригодный для ArticleView. */
function pageAsPublication(key: MenuPageKey, content: PageContent, label: Localized): Publication {
  return {
    id: `page-${key}`,
    createdAt: 0,
    order: 0,
    title: label,
    type: "article",
    color: "#000000",
    image: "",
    url: "",
    hashtags: [],
    enEnabled: true,
    blocks: { en: content.en ?? [], ru: content.ru ?? [] },
  };
}

export function SitePage() {
  const data = useSite();
  const ready = useSiteReady();
  const sync = useSyncState();
  // Регион (ru / global) определяем до показа ленты: блоки «Соцсети» и
  // «Заказать работу» отличаются в двух версиях, и переключение на глазах
  // у посетителя выглядело бы как мерцание.
  const { pending: regionPending } = useRegion();
  const { id, page } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const privacyMatch = useMatch("/privacy");
  const { locale, setLocale, t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [cardsReady, setCardsReady] = useState(false);
  // Снег: включён по умолчанию, выключатель сохраняет выбор в localStorage.
  const [snowOn, setSnowOn] = useState(readSnowOn);
  function toggleSnow() {
    setSnowOn((v) => {
      const next = !v;
      try {
        localStorage.setItem("led-snow", next ? "on" : "off");
      } catch {
        /* приватный режим — просто не сохраняем выбор */
      }
      return next;
    });
  }
  // Один и тот же брейкпоинт, что в CSS (max-width: 799px): статья существует
  // в единственном экземпляре — либо десктопном, либо мобильном. Раньше оба
  // монтировались одновременно и каждый выполнял embed-коды и галереи сам по
  // себе, поэтому виджеты работали дважды и «начинали заново».
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 799px)").matches,
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 799px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const article = id ? data.publications.find((p) => p.id === id) : undefined;
  const menuKey = page && MENU_KEYS.has(page) ? (page as MenuPageKey) : undefined;
  const menuContent = menuKey ? data.pages[menuKey] : undefined;
  const menuPub =
    menuKey && menuContent ? pageAsPublication(menuKey, menuContent, pageLabel(data.pages, menuKey)) : undefined;
  const isPrivacy = Boolean(privacyMatch);
  const stageArticle = article ?? menuPub ?? (isPrivacy ? privacyPublication : undefined);
  const open = Boolean(stageArticle);

  // Любая смена маршрута (открытие страницы/статьи) сворачивает меню.
  useEffect(() => {
    setMenuOpen(false);
  }, [id, page, isPrivacy]);

  // Закрытие политики конфиденциальности возвращает туда, откуда её открыли
  // (ссылка из формы или из cookie-уведомления запоминает маршрут в state);
  // остальные статьи закрываются на главную, как раньше.
  const navState = location.state as { from?: unknown } | null;
  const privacyBack =
    typeof navState?.from === "string" &&
    navState.from.startsWith("/") &&
    !navState.from.startsWith("//") &&
    navState.from !== "/privacy"
      ? navState.from
      : "/";
  function closeArticle() {
    navigate(isPrivacy ? privacyBack : "/");
  }

  // Splash Screen держит сайт скрытым, пока не подтянутся данные и не
  // загрузятся изображения первых карточек ленты. Так лента не «выпрыгивает»
  // пустыми карточками, а появляется сразу с готовым содержимым (с анимацией
  // «домино»). Сверху стоит ограничение по времени, чтобы экран загрузки
  // никогда не зависал из-за медленной картинки.
  useEffect(() => {
    if (!ready || cardsReady) return;
    const sources = visiblePublications(data, locale)
      .slice(0, 20)
      .map((p) => resolveSrc(p.image))
      .filter((src) => src && !src.startsWith("data:"));
    if (sources.length === 0) {
      setCardsReady(true);
      return;
    }
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      if (!cancelled) setCardsReady(true);
    }, 2500);
    Promise.all(
      sources.map(
        (src) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => resolve();
            img.onerror = () => resolve();
            img.src = src;
          }),
      ),
    ).then(() => {
      if (!cancelled) setCardsReady(true);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [ready, cardsReady, data, locale]);

  // На мобильном основная лента должна оставаться на месте, пока поверх неё
  // открыт просмотр статьи. Сам .stage-reader при этом остаётся единственным
  // scroll-контейнером, поэтому длинные статьи продолжают прокручиваться.
  useEffect(() => {
    const media = window.matchMedia("(max-width: 799px)");
    const html = document.documentElement;
    const body = document.body;
    let locked = false;
    let savedScrollX = 0;
    let savedScrollY = 0;
    const previous = {
      htmlOverflow: html.style.overflow,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyLeft: body.style.left,
      bodyRight: body.style.right,
      bodyWidth: body.style.width,
      bodyOverflow: body.style.overflow,
    };

    function lockPage() {
      if (locked) return;
      locked = true;
      savedScrollX = window.scrollX;
      savedScrollY = window.scrollY;
      html.classList.add("mobile-article-open");
      body.classList.add("mobile-article-open");
      html.style.overflow = "hidden";
      body.style.position = "fixed";
      body.style.top = `-${savedScrollY}px`;
      body.style.left = `-${savedScrollX}px`;
      body.style.right = "0";
      body.style.width = "100%";
      body.style.overflow = "hidden";
    }

    function unlockPage() {
      if (!locked) return;
      html.classList.remove("mobile-article-open");
      body.classList.remove("mobile-article-open");
      html.style.overflow = previous.htmlOverflow;
      body.style.position = previous.bodyPosition;
      body.style.top = previous.bodyTop;
      body.style.left = previous.bodyLeft;
      body.style.right = previous.bodyRight;
      body.style.width = previous.bodyWidth;
      body.style.overflow = previous.bodyOverflow;
      window.scrollTo(savedScrollX, savedScrollY);
      locked = false;
    }

    function syncLock() {
      if (open && media.matches) lockPage();
      else unlockPage();
    }

    syncLock();
    media.addEventListener("change", syncLock);
    return () => {
      media.removeEventListener("change", syncLock);
      unlockPage();
    };
  }, [open]);

  if (!ready) {
    return <SiteLoader />;
  }

  // База не ответила и кэша нет: вместо пустой страницы — экран ошибки
  // с кнопкой повтора. С кэшем сайт ниже показывается как обычно.
  if (sync.mode === "offline" && !hasSiteContent(data)) {
    return (
      <div className="site-error" role="alert">
        <p className="site-error-title">{t("Couldn’t load the site", "Не удалось загрузить сайт")}</p>
        <p className="site-error-text">
          {sync.error
            ? t(`Connection problem: ${sync.error}`, `Проблема с подключением: ${sync.error}`)
            : t("Check your connection and try again.", "Проверьте подключение и попробуйте снова.")}
        </p>
        <button type="button" className="site-error-retry" onClick={retrySiteLoad}>
          {t("Try again", "Попробовать снова")}
        </button>
      </div>
    );
  }

  if (!cardsReady || regionPending) {
    return <SiteLoader />;
  }

  return (
    <div className="page">
      {sync.mode === "offline" && (
        <div className="offline-note" role="status">
          <span>
            {t(
              "You’re offline — showing the last saved version.",
              "Нет связи с базой — показываем последнюю сохранённую версию.",
            )}
          </span>
          <button type="button" className="offline-note-retry" onClick={retrySiteLoad}>
            {t("Retry", "Повторить")}
          </button>
        </div>
      )}
      <div className={`site${menuOpen ? " menu-open" : ""}`}>
        {!open && <Banner data={data.banner} variant="hero" />}
        {/* Кнопка «закрыть» живёт в углу самой статьи (.stage-close внутри
            Stage): на компьютере — слева вверху, на телефоне — справа вверху. */}
        <nav className="desktop-menu" aria-label={t("Menu", "Меню")}>
          {/* «Обо мне» и «Портфолио» ведут на отдельный сайт-портфолио,
              в новой вкладке. «Контакты» больше нет — вместо неё кнопка
              выключателя снега с рисунком символами. */}
          <a className="menu-item" href={PORTFOLIO_ABOUT_URL} target="_blank" rel="noreferrer">
            <span className="menu-item-text">{t("About me", "Обо мне")}</span>
          </a>
          <a className="menu-item" href={PORTFOLIO_URL} target="_blank" rel="noreferrer">
            <span className="menu-item-text">{t("Portfolio", "Портфолио")}</span>
          </a>
          <button
            type="button"
            className="menu-item menu-item--snow"
            onClick={toggleSnow}
            aria-pressed={snowOn}
            aria-label={snowOn ? t("Turn snow off", "Выключить снег") : t("Turn snow on", "Включить снег")}
          >
            <span className="menu-item-text">{snowOn ? "⋆⁺₊❅." : "乁(ಥ_ಥ)ㄏ"}</span>
          </button>
        </nav>
        <Sidebar
          data={data}
          articleOpen={open}
          activeId={article?.id}
          onOpenArticle={(next) => navigate(`/p/${next}`)}
          onHome={() => navigate("/")}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen((v) => !v)}
        />
        {open && stageArticle && !isMobile && (
          <Stage banner={data.banner} article={stageArticle} onClose={closeArticle} />
        )}
        {open && stageArticle && isMobile && (
          <div className="mobile-sheet">
            <Stage banner={data.banner} article={stageArticle} onClose={closeArticle} />
          </div>
        )}
      </div>
      {/* Подвал вне .site: градиент привязан к нижней границе страницы и не
          уезжает вместе с сайтом, когда открыто верхнее меню. */}
      <div className="page-footer">
        <div className="foot-lines">
          <p>
            <button
              type="button"
              className="lang-switch"
              onClick={() => setLocale(locale === "en" ? "ru" : "en")}
            >
              {locale === "en" ? "EN" : "RU"}
            </button>
            <span className="lang-dot"> · </span>
            {t("© LEDNIQUE — 2026. All Rights Reserved.", "© LEDNIQUE — 2026. Все права защищены.")}
          </p>
          <p>
            <Link to="/privacy" state={{ from: location.pathname }}>
              {t("Privacy Policy", "Политика конфиденциальности")}
            </Link>
          </p>
        </div>
      </div>
      {/* Снегопад поверх страницы: canvas не ловит клики (pointer-events: none). */}
      <Snowfall on={snowOn} />
      <MenuPanel open={menuOpen} onClose={() => setMenuOpen(false)} snowOn={snowOn} onToggleSnow={toggleSnow} />
    </div>
  );
}
