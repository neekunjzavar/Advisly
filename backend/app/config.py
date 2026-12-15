"""Runtime configuration. Everything is overridable through environment variables."""
from functools import lru_cache
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND = Path(__file__).resolve().parents[1]
_INSECURE = "dev-only-change-me-dev-only-change-me"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=_BACKEND / ".env", extra="ignore")

    env: str = "development"  # development | test | production
    database_url: str = f"sqlite:///{(_BACKEND / 'magellan.db').as_posix()}"

    jwt_secret: str = _INSECURE
    jwt_ttl_minutes: int = 480
    # Signs execution clearances. The Go router holds the same secret and rejects anything unsigned.
    clearance_secret: str = _INSECURE
    # Fernet key for PAN at rest. Derived from jwt_secret when blank (development only).
    field_encryption_key: str = ""

    # LLM. "auto" picks anthropic when a key exists, else vllm when a URL exists, else offline.
    llm_provider: str = "auto"  # auto | anthropic | vllm | offline
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-5"
    anthropic_fallbacks: bool = True
    vllm_base_url: str = ""
    vllm_model: str = "meta-llama/Llama-3.3-70B-Instruct"
    vllm_api_key: str = ""
    llm_timeout_seconds: float = 120.0  # a self-hosted model can take over a minute to load
    vllm_keep_alive: str = ""  # Ollama only, for example 30m. Leave blank on vLLM.
    data_region: str = "India"  # where the database runs; the Privacy Notice quotes it
    vllm_seed: int = 7  # fixed for repeatable answers; a negative value leaves it out (Gemini rejects the field)

    # Execution router (Go). Blank uses the in-process Python router.
    router_url: str = ""

    # Synthetic data. demo_mode seeds the fictional firm on an empty database.
    demo_mode: bool = True
    # Password for the seeded accounts. Change it before showing the app to anyone.
    demo_password: str = "Magellan@2026"
    # One-click role buttons on the sign-in page. Off by default, so sign-in needs a password.
    demo_login: bool = False
    demo_access_code: str = ""

    # Offers the "Demo mode" switch on the sign-in and sign-up pages. An account opened with it on passes
    # every identity check without a real verification and gets the standard agreement straight away.
    # Turn it off wherever real clients sign up.
    demo_signup: bool = True

    # Advisers may apply to join the firm; an administrator approves them. With the synthetic demo data on
    # (DEMO_MODE) there is no real firm office, so the application is approved automatically after this many
    # seconds, recorded as a simulated approval. 0 turns automatic approval off.
    adviser_applications: bool = True
    demo_adviser_approval_seconds: int = 10

    # Accounts
    public_signup: bool = True  # clients may open an account themselves
    login_max_failures: int = 5
    login_lock_minutes: int = 15
    app_url: str = "http://localhost:8000"  # used in emailed links
    grievance_email: str = "grievance@northstar.test"  # named in the Terms of Service
    privacy_email: str = "privacy@northstar.test"  # the grievance officer for personal data, named in the Privacy Notice

    # Delivery. Email goes through Brevo's HTTPS API when BREVO_API_KEY is set, else over SMTP when SMTP_HOST is
    # set. With neither, messages stay in the outbox table and, outside production with sandbox_delivery on, the
    # app shows them on screen so the flow can be completed on a laptop.
    brevo_api_key: str = ""
    brevo_api_url: str = "https://api.brevo.com/v3/smtp/email"
    # "Name <address>". The address must be a sender verified in Brevo. Blank uses smtp_from.
    mail_from: str = ""
    # Where replies go. Blank uses the address in mail_from.
    mail_reply_to: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "Advisly <no-reply@advisly.local>"
    sandbox_delivery: bool = True

    # Embeddings for long-term memory, from the same OpenAI-compatible server as VLLM_BASE_URL
    # (Ollama: nomic-embed-text). Blank uses local feature hashing.
    embedding_model: str = ""

    # Temporal. With an address set, onboarding also runs as a durable Temporal workflow that
    # reminds quiet clients and flags stalled ones. Blank keeps the database engine alone.
    temporal_address: str = ""
    temporal_namespace: str = "default"
    temporal_task_queue: str = "magellan-onboarding"
    temporal_ui_url: str = ""
    temporal_api_key: str = ""  # Temporal Cloud: connects over TLS with this key
    onboarding_reminder_minutes: float = 2880.0  # two days
    onboarding_max_reminders: int = 3

    # Audit anchoring: checkpoint roots are also recorded outside this database.
    # witness_url points at the witness service; anchor_s3_bucket at an S3 Object Lock bucket.
    witness_url: str = ""
    witness_token: str = ""
    witness_public_key: str = ""  # pin the witness's Ed25519 key once known
    anchor_s3_bucket: str = ""
    anchor_s3_region: str = "ap-south-1"
    anchor_retention_years: int = 5

    # Live market data. A simulated feed moves exchange-traded prices every few seconds.
    market_feed: bool = True
    # Real prices. With NSE_FEED_URL set, shares and ETFs with an NSE symbol take NSE's prices (through the
    # market-feed service, unofficial). With AMFI_NAV_URL set, mutual funds with an AMFI code take AMFI's daily NAV.
    # Anything without a real source keeps the labelled simulation. Blank = everything simulated (tests, offline).
    nse_feed_url: str = ""
    nse_poll_seconds: float = 20.0
    amfi_nav_url: str = ""
    amfi_poll_seconds: int = 6 * 3600
    # Past NAVs for charts and research metrics, from mfapi.in (a free mirror of AMFI's history). {code} is the scheme code.
    mf_history_url: str = ""
    # Angel One SmartAPI. With a Publisher API key, clients can connect their own Angel One account on the
    # Investments page; their holdings and cash then come from Angel One. Blank: the option shows as not available.
    angelone_api_key: str = ""
    # Owner-only test login (scripts/angelone_check.py). Never needed for clients.
    angelone_client_code: str = ""
    angelone_mpin: str = ""
    angelone_totp_secret: str = ""
    # SEBI's public RSS feed. Leave blank to switch the regulatory feed off (tests, offline installs).
    sebi_feed_url: str = "https://www.sebi.gov.in/sebirss.xml"
    sebi_feed_seconds: int = 3600
    # Push notifications to the mobile app through Expo's push service.
    push_enabled: bool = True
    # Sandbox only: accept any correctly formed PAN and Aadhaar, as if UIDAI had them on file.
    sandbox_any_identity: bool = True
    # The Agreement Agent drafts from this standard fee as soon as a client signs their risk profile.
    # Off: every agreement waits for an adviser to set the fee.
    auto_draft_agreement: bool = False
    standard_fee_mode: str = "aua"  # aua (percent of assets a year) | flat (rupees a year)
    standard_fee_value: float = 1.0
    standard_fee_advance_months: int = 3
    market_tick_seconds: float = 5.0

    # e-KYC. Path to the Tesseract OCR binary; blank finds it on PATH.
    tesseract_cmd: str = ""
    # OpenCV face models (YuNet detector, SFace recogniser). The Docker image downloads them here.
    face_models_dir: str = str(_BACKEND / "models")

    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,app://magellan"
    api_rate_limit_per_minute: int = 120
    web_dist: str = str(_BACKEND.parent / "web" / "out")

    @model_validator(mode="after")
    def _refuse_insecure_production(self) -> "Settings":
        if self.env == "production" and _INSECURE in (self.jwt_secret, self.clearance_secret):
            raise ValueError("JWT_SECRET and CLEARANCE_SECRET must be set in production")
        if self.env == "production" and self.demo_login and not self.demo_access_code:
            raise ValueError("DEMO_LOGIN in production needs DEMO_ACCESS_CODE")
        return self

    @property
    def email_provider(self) -> str:
        """brevo, smtp, or none."""
        if self.brevo_api_key:
            return "brevo"
        if self.smtp_host:
            return "smtp"
        return "none"

    @property
    def resolved_llm_provider(self) -> str:
        if self.llm_provider != "auto":
            return self.llm_provider
        if self.anthropic_api_key:
            return "anthropic"
        if self.vllm_base_url:
            return "vllm"
        return "offline"


@lru_cache
def get_settings() -> Settings:
    return Settings()
