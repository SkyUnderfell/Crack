import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  authenticateWithLine,
  drawPrize,
  getApiErrorMessage,
} from "./api";
import { hasLiffConfig } from "./config";
import { fetchPrizeStock } from "./inventory-service";
import { getLineIdToken } from "./line";
import { localizePrizeName } from "./prize-names";
import type { DrawResult, PrizeCategory, PrizeStock } from "./types";

type AuthState = "checking" | "ready" | "missing-config" | "error";
type DrawState = "idle" | "drawing" | "result" | "error";

const initialStock: PrizeStock[] = [
  { category: "plate", label: "จาน", remaining: null },
  { category: "bowl", label: "ชาม", remaining: null },
  { category: "opener", label: "ที่เปิดขวด", remaining: null },
];

const prizeImages: Record<PrizeCategory, string> = {
  plate: "/images/plate.png",
  bowl: "/images/bowl.png",
  opener: "/images/bottle-opener.jpg",
};

const prizeNumbers: Record<PrizeCategory, string> = {
  plate: "01",
  bowl: "02",
  opener: "03",
};

function formatDrawTime(value: string | null): string {
  if (!value) return "ไม่มีข้อมูลเวลา";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "ไม่มีข้อมูลเวลา";
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function App() {
  const [stock, setStock] = useState<PrizeStock[]>(initialStock);
  const [stockError, setStockError] = useState("");
  const [stockLoading, setStockLoading] = useState(true);
  const [authState, setAuthState] = useState<AuthState>(
    hasLiffConfig ? "checking" : "missing-config",
  );
  const [authMessage, setAuthMessage] = useState("");
  const [memberName, setMemberName] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [drawState, setDrawState] = useState<DrawState>("idle");
  const [drawError, setDrawError] = useState("");
  const [result, setResult] = useState<DrawResult | null>(null);
  const [alreadyDrawn, setAlreadyDrawn] = useState(false);
  const [drawLocked, setDrawLocked] = useState(false);
  const didInitialize = useRef(false);

  const totalRemaining = useMemo(() => {
    if (stock.length === 0 || stock.some((item) => item.remaining === null)) {
      return null;
    }
    return stock.reduce((total, item) => total + (item.remaining ?? 0), 0);
  }, [stock]);

  const refreshStock = useCallback(async () => {
    setStockLoading(true);
    setStockError("");
    try {
      const currentStock = await fetchPrizeStock();
      setStock(currentStock);
      if (currentStock.every((item) => item.remaining === null)) {
        setStockError(
          "ไม่พบประเภทรางวัลที่รองรับในข้อมูลตาราง prizes",
        );
      }
    } catch (error) {
      setStockError(
        error instanceof Error ? error.message : "โหลดข้อมูลรางวัลไม่สำเร็จ",
      );
    } finally {
      setStockLoading(false);
    }
  }, []);

  const authenticate = useCallback(async () => {
    setAuthState("checking");
    setAuthMessage("");
    setDrawError("");
    try {
      const idToken = await getLineIdToken();
      const identity = await authenticateWithLine(idToken);
      setSessionToken(identity.sessionToken ?? "");
      setMemberName(identity.member.displayName);
      setAuthState("ready");
      setDrawState("idle");
      if (identity.existingResult) {
        setResult(identity.existingResult);
        setAlreadyDrawn(true);
        setDrawState("result");
      }
    } catch (error) {
      const lineMessage =
        error instanceof Error
          ? error.message
          : "";
      const message =
        error instanceof ApiError
          ? getApiErrorMessage(error)
          : lineMessage === "Redirecting to LINE Login."
            ? "กำลังเชื่อมต่อไปยัง LINE…"
            : lineMessage === "Open this page from LINE or sign in with LINE to continue."
              ? "กรุณาเปิดหน้านี้ผ่าน LINE หรือเข้าสู่ระบบด้วย LINE"
              : lineMessage === "LINE did not provide an ID token. Please sign in again."
                ? "ไม่สามารถยืนยันตัวตนกับ LINE ได้ กรุณาเข้าสู่ระบบอีกครั้ง"
                : "เข้าสู่ระบบ LINE ไม่สำเร็จ กรุณาตรวจสอบการตั้งค่าแล้วลองใหม่";
     if (lineMessage === "Redirecting to LINE Login.") {
  setAuthState("error");
  setAuthMessage(message);
  return;
}
      if (!hasLiffConfig) {
        setAuthState("missing-config");
      } else {
        setAuthState("error");
        setAuthMessage(message);
      }
    }
  }, []);

  useEffect(() => {
    if (didInitialize.current) return;
    didInitialize.current = true;
    void refreshStock();
    if (hasLiffConfig) {
      void authenticate();
    }
  }, [authenticate, refreshStock]);

  const handleDraw = async () => {
    if (!sessionToken || drawState === "drawing" || result || drawLocked) return;
    setDrawState("drawing");
    setDrawError("");
    try {
      const drawnPrize = await drawPrize(sessionToken);
      setResult(drawnPrize);
      setAlreadyDrawn(false);
      setDrawState("result");
      void refreshStock();
    } catch (error) {
      if (error instanceof ApiError && error.result) {
        setResult(error.result);
        setAlreadyDrawn(true);
        setDrawState("result");
        void refreshStock();
        return;
      }

      const message = getApiErrorMessage(error);
      const sessionExpired =
        error instanceof ApiError &&
        (error.status === 401 ||
          error.status === 403 ||
          error.code === "MISSING_SESSION_TOKEN" ||
          error.code === "INVALID_SESSION_TOKEN" ||
          error.code === "SESSION_EXPIRED" ||
          error.code === "EXPIRED_SESSION" ||
          error.code === "SESSION_INVALID");
      if (
        error instanceof ApiError &&
        ["ALREADY_DRAWN", "DUPLICATE_DRAW", "DRAW_ALREADY_COMPLETED"].includes(
          error.code ?? "",
        )
      ) {
        setDrawLocked(true);
      }
      if (sessionExpired) {
        setSessionToken("");
        setAuthState("error");
        setAuthMessage(message);
      } else {
        setDrawError(message);
      }
      setDrawState("error");
    }
  };

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />
      <header className="site-header">
        <a className="brand" href="#" aria-label="หน้าแรกกิจกรรมจับรางวัลโกลเดน อาวร์">
          <span className="brand-mark" aria-hidden="true">
            <span />
          </span>
          <span className="brand-copy">
            <strong>GOLDEN HOUR</strong>
            <small>งานเฉลิมฉลองของชุมชน</small>
          </span>
        </a>
        <div className="event-tag">
          <span className="live-dot" />
          <span>จับรางวัลชุมชน</span>
        </div>
      </header>

      <main>
        <section className="hero" aria-labelledby="event-title">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="eyebrow-line" />
              จับรางวัลสายฮา ลุ้นของจริง
            </div>
            <h1 id="event-title">
              ลุ้นรับของรางวัล
              <br />
              <span>ขำ ๆ ไปด้วย</span>
            </h1>
            <div className="community-proof">
              <div className="avatar-stack" aria-hidden="true">
                <span>G</span>
                <span>H</span>
                <span>✦</span>
              </div>
              <p>
                <strong>ฮากันทั้งชุมชน</strong>
                <span>ลุ้นรับจาน ชาม หรือที่เปิดขวดกลับบ้าน</span>
              </p>
            </div>
          </div>

          <section
            className={`draw-card ${result ? "has-result" : ""}`}
            aria-label="กิจกรรมจับรางวัลของคุณ"
          >
            <div className="card-glow" aria-hidden="true" />
            <div className="draw-card-top">
              <span className="mini-label">ถึงตาคุณแล้ว</span>
              <span className={`turn-badge ${result ? "is-complete" : ""}`}>
                <span className="badge-dot" />
                {result ? "บันทึกผลแล้ว" : "ลุ้นได้ 1 ครั้ง"}
              </span>
            </div>

            <div className="draw-emblem" aria-hidden="true">
              <div className="emblem-ring ring-outer" />
              <div className="emblem-ring ring-inner" />
              <div className="emblem-star">✦</div>
              <span className="emblem-spark spark-a">✧</span>
              <span className="emblem-spark spark-b">✦</span>
            </div>

            <div className="draw-card-copy">
              {result ? (
                <>
                  <p className="mini-label">
                    {alreadyDrawn ? "รางวัลที่บันทึกไว้ของคุณ" : "รางวัลของคุณ"}
                  </p>
                  <h2>{localizePrizeName(result.prizeName)}</h2>
                  <p className="draw-subtitle">
                    {memberName
                      ? `บันทึกผลของคุณ ${memberName} แล้ว`
                      : "ของขวัญพิเศษสำหรับคุณโดยเฉพาะ"}
                  </p>
                </>
              ) : (
                <>
                  <p className="mini-label">
                    {authState === "ready" ? "ยินดีต้อนรับสู่กิจกรรม" : "ของรางวัลกำลังรอคุณ"}
                  </p>
                  <h2>{memberName ? `สวัสดี คุณ${memberName}` : "พร้อมลุ้นรับรางวัลหรือยัง?"}</h2>
                  <p className="draw-subtitle">
                    {authState === "ready"
                      ? "ถึงเวลาลุ้นรับรางวัลของคุณแล้ว"
                      : "เข้าสู่ระบบด้วย LINE เพื่อร่วมจับรางวัล"}
                  </p>
                </>
              )}
            </div>

            {result ? (
              <div className="result-stamp" role="status">
                <span className="stamp-check">✓</span>
                <span>
                  <strong>{alreadyDrawn ? "คุณเคยจับรางวัลแล้ว" : "บันทึกผลการจับรางวัลแล้ว"}</strong>
                  <small>{formatDrawTime(result.drawnAt)}</small>
                </span>
              </div>
            ) : (
              <button
                className={`draw-button ${drawState === "drawing" ? "is-drawing" : ""}`}
                type="button"
                onClick={authState === "ready" ? handleDraw : authenticate}
                disabled={
                  authState === "checking" ||
                  authState === "missing-config" ||
                  drawState === "drawing" ||
                  drawLocked
                }
              >
                <span className="button-label">
                  {drawState === "drawing"
                    ? "กำลังจับรางวัล"
                    : drawLocked
                        ? "คุณจับรางวัลแล้ว"
                        : authState === "ready"
                          ? "จับรางวัลของฉัน"
                          : authState === "checking"
                            ? "กำลังเชื่อมต่อ LINE"
                            : "เข้าสู่ระบบด้วย LINE"}
                </span>
                <span className="button-arrow" aria-hidden="true">
                  {drawState === "drawing" ? <span className="spinner" /> : "↗"}
                </span>
              </button>
            )}

            <p className="one-draw-note">
              <span aria-hidden="true">✦</span>
              บัญชี LINE จับได้ 1 ครั้ง · ทุกคนมีรางวัล
            </p>
            {authMessage && (
              <p className="inline-notice" role="status">
                {authMessage}
              </p>
            )}
            {drawError && (
              <p className="inline-error" role="alert">
                {drawError}
              </p>
            )}
          </section>
        </section>

        <section className="inventory-section" aria-labelledby="inventory-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">
                <span className="eyebrow-line" />
                เปิดคลังของรางวัล
              </p>
              <h2 id="inventory-title">ของขวัญฮา ๆ สำหรับทุกคน</h2>
              <p className="section-description">
                มีทั้งจาน ชาม และที่เปิดขวด ลุ้นชิ้นไหนก็ยิ้มได้
              </p>
            </div>
            <div className="stock-total">
              <span className="stock-total-number">
                {stockLoading ? "—" : totalRemaining === null ? "—" : totalRemaining}
              </span>
              <span className="stock-total-label">รางวัลคงเหลือ</span>
            </div>
          </div>

          <div className="prize-grid">
            {stock.map((item) => (
              <article className={`prize-card prize-${item.category}`} key={item.category}>
                <div className="prize-card-top">
                  <span className="prize-index">{prizeNumbers[item.category]}</span>
                  <span className="prize-ornament" aria-hidden="true">✦</span>
                </div>
                <div className="prize-art" aria-hidden="true">
                  <img
                    className={`prize-image prize-image-${item.category}`}
                    src={prizeImages[item.category]}
                    alt={item.label}
                  />
                </div>
                <div className="prize-card-bottom">
                  <div>
                    <h3>{item.label}</h3>
                  </div>
                  <div className="stock-count">
                    <strong>
                      {stockLoading
                        ? "—"
                        : item.remaining === null
                          ? "—"
                          : item.remaining}
                    </strong>
                    <span>ชิ้น</span>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {(stockError || stockLoading) && (
            <p className={stockError ? "inventory-message error" : "inventory-message"}>
              {stockLoading ? "กำลังตรวจสอบจำนวนรางวัล…" : stockError}
            </p>
          )}
          <p className="inventory-footnote">
            อัปเดตจำนวนรางวัลจากคลังแบบเรียลไทม์ โอกาสได้รับรางวัลขึ้นอยู่กับจำนวนที่เหลือ
          </p>
        </section>

        <section className="how-it-works" aria-label="ขั้นตอนการจับรางวัล">
          <div className="how-step">
            <span className="step-number">01</span>
            <div>
              <strong>เข้าสู่ระบบอย่างปลอดภัย</strong>
              <p>ยืนยันตัวตนผ่าน LINE เพื่อความยุติธรรม</p>
            </div>
          </div>
          <span className="step-connector" aria-hidden="true" />
          <div className="how-step">
            <span className="step-number">02</span>
            <div>
              <strong>จับรางวัลได้หนึ่งครั้ง</strong>
              <p>ของรางวัลทุกชิ้นมีผู้ได้รับแน่นอน</p>
            </div>
          </div>
          <span className="step-connector" aria-hidden="true" />
          <div className="how-step">
            <span className="step-number">03</span>
            <div>
              <strong>รับรางวัลและฉลองไปด้วยกัน</strong>
              <p>บันทึกผลการจับรางวัลของคุณอย่างปลอดภัย</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <a className="footer-brand" href="#">โกลเดน อาวร์ <span>✦</span></a>
        <p>ช่วงเวลาดี ๆ ที่สร้างขึ้นเพื่อชุมชนของเรา</p>
        <span className="footer-year">กิจกรรมเฉลิมฉลองของชุมชน</span>
      </footer>
    </div>
  );
}

export default App;
