import { Link } from "react-router-dom";
import { PORTFOLIO_ABOUT_URL, PORTFOLIO_URL } from "../defaults";
import { useI18n } from "../i18n";

type MenuPanelProps = {
  open: boolean;
  onClose: () => void;
  /** Состояние снега и выключатель: кнопка «контакты» заменена на него. */
  snowOn: boolean;
  onToggleSnow: () => void;
};

/**
 * Верхнее меню мобильной шапки. Выезжает сверху, сдвигая страницу вниз.
 * «Обо мне» и «Портфолио» ведут на отдельный сайт-портфолио (новая вкладка),
 * а вместо «Контактов» — кнопка выключателя снега с рисунком символами.
 * Также здесь перенос переключателя языка и подписи © LEDNIQUE — на десктопе
 * они остаются в подвале.
 */
export function MenuPanel({ open, onClose, snowOn, onToggleSnow }: MenuPanelProps) {
  const { locale, setLocale, t } = useI18n();

  return (
    <div className={`menu-panel${open ? " is-open" : ""}`} aria-hidden={!open}>
      <div className="menu-items">
        <a
          className="menu-item"
          href={PORTFOLIO_ABOUT_URL}
          target="_blank"
          rel="noreferrer"
          onClick={onClose}
        >
          <span className="menu-item-text">{t("about me", "обо мне")}</span>
        </a>
        <a className="menu-item" href={PORTFOLIO_URL} target="_blank" rel="noreferrer" onClick={onClose}>
          <span className="menu-item-text">{t("portfolio", "портфолио")}</span>
        </a>
        <button
          type="button"
          className="menu-item menu-item--snow"
          onClick={() => {
            onToggleSnow();
            onClose();
          }}
          aria-pressed={snowOn}
          aria-label={snowOn ? t("Turn snow off", "Выключить снег") : t("Turn snow on", "Включить снег")}
        >
          <span className="menu-item-text">{snowOn ? "⋆⁺₊❅." : "乁(ಥ_ಥ)ㄏ"}</span>
        </button>
      </div>
      <div className="menu-foot">
        <span className="menu-foot-line">
          <button
            type="button"
            className="lang-switch"
            onClick={() => setLocale(locale === "en" ? "ru" : "en")}
          >
            {locale === "en" ? "EN" : "RU"}
          </button>
          <span className="lang-dot"> · </span>
          {t("© LEDNIQUE — 2026. All Rights Reserved.", "© LEDNIQUE — 2026. Все права защищены.")}
        </span>
        {/* Политика конфиденциальности — вторая строка подвала (на мобильном
            подвал переехал в это меню). Ссылка нужна постоянно доступной:
            ч. 2 ст. 18.1 152-ФЗ. */}
        <Link to="/privacy" state={{ from: "/" }} onClick={onClose}>
          {t("Privacy Policy", "Политика конфиденциальности")}
        </Link>
      </div>
    </div>
  );
}
