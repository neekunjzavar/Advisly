"""Check the firm's own Angel One SmartAPI setup end to end, with the owner's account.

Reads ANGELONE_API_KEY, ANGELONE_CLIENT_CODE, ANGELONE_MPIN and ANGELONE_TOTP_SECRET from the environment (.env),
signs in, and reads the profile, holdings, today's positions and funds. Prints counts and totals only: never a
token, MPIN or TOTP. Read-only: it places no order.

    docker compose -p magellan exec app python -m app.brokers.check
"""


from . import angelone


def main() -> int:
    if not angelone.configured():
        print("ANGELONE_API_KEY is not set. Add it to .env and restart the app.")
        return 1
    try:
        token = angelone.owner_login()
    except angelone.AngelOneError as exc:
        print(f"Login failed: {exc}")
        return 1
    api = angelone.Client(token)
    try:
        profile = api.profile()
        holdings = api.holdings()
        today = api.todays_buys()
        cash = api.available_cash()
    except angelone.AngelOneError as exc:
        print(f"Signed in, but a read failed: {exc}")
        return 1
    finally:
        api.close()
    name = profile.get("name", "")
    print(f"Signed in to Angel One as {name.split()[0] if name else 'the account owner'}.")
    print(f"Holdings: {len(holdings)} · bought today: {len(today)} · available cash: ₹{cash:,.2f}")
    for h in holdings[:20]:
        print(f"  {h.symbol:<14} {h.quantity:>8g} shares · average ₹{h.average_price:,.2f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
