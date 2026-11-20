package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"
)

// Rejection reasons. The strings match the Python implementation.
var (
	ErrMalformed    = errors.New("malformed clearance")
	ErrBadSignature = errors.New("bad signature")
	ErrExpired      = errors.New("clearance expired")
	ErrWrongBasket  = errors.New("clearance is for another basket")
	ErrChanged      = errors.New("basket changed after clearance")
	ErrNoRoute      = errors.New("no healthy venue for instrument kind")
)

// Leg is one order inside a basket.
type Leg struct {
	LegID  string  `json:"leg_id"`
	Side   string  `json:"side"`
	Code   string  `json:"code"`
	Amount float64 `json:"amount"`
	Kind   string  `json:"kind"`
}

// Basket is a cleared set of legs.
type Basket struct {
	BasketID  string `json:"basket_id"`
	Clearance string `json:"clearance"`
	Legs      []Leg  `json:"legs"`
}

// Result is the acknowledgement for one leg.
type Result struct {
	LegID     string  `json:"leg_id"`
	Venue     string  `json:"venue"`
	VenueRef  string  `json:"venue_ref"`
	Status    string  `json:"status"`
	LatencyMs float64 `json:"latency_ms"`
}

// Venue is a place orders can go. Production adapters implement the same interface.
type Venue interface {
	Name() string
	Supports(kind string) bool
	Healthy() bool
	ExpectedLatency() time.Duration
	Place(ctx context.Context, basketID string, leg Leg) (string, error)
}

type simulatedVenue struct {
	name    string
	kinds   map[string]bool
	latency time.Duration
	healthy bool
}

func (v *simulatedVenue) Name() string                   { return v.name }
func (v *simulatedVenue) Supports(kind string) bool      { return v.kinds[kind] }
func (v *simulatedVenue) Healthy() bool                  { return v.healthy }
func (v *simulatedVenue) ExpectedLatency() time.Duration { return v.latency }

func (v *simulatedVenue) Place(ctx context.Context, basketID string, leg Leg) (string, error) {
	select {
	case <-time.After(v.latency):
	case <-ctx.Done():
		return "", ctx.Err()
	}
	sum := sha256.Sum256([]byte(basketID + leg.LegID))
	prefix := v.name
	if len(prefix) > 3 {
		prefix = prefix[:3]
	}
	return prefix + "-" + strings.ToUpper(hex.EncodeToString(sum[:5])), nil
}

func kinds(values ...string) map[string]bool {
	set := make(map[string]bool, len(values))
	for _, v := range values {
		set[v] = true
	}
	return set
}

// DefaultVenues lists the sandbox venues.
func DefaultVenues() []Venue {
	mf := kinds("mutual_fund")
	listed := kinds("equity", "gold", "bond")
	return []Venue{
		&simulatedVenue{"BSE_STAR_MF", mf, 12 * time.Millisecond, true},
		&simulatedVenue{"NSE_NMF_II", mf, 16 * time.Millisecond, true},
		&simulatedVenue{"MFU", mf, 22 * time.Millisecond, true},
		&simulatedVenue{"BROKER_ALPHA", listed, 6 * time.Millisecond, true},
		&simulatedVenue{"BROKER_BETA", listed, 9 * time.Millisecond, true},
		&simulatedVenue{"AIF_DESK", kinds("aif"), 40 * time.Millisecond, true},
	}
}

// Router verifies clearances and dispatches legs.
type Router struct {
	secret []byte
	venues []Venue
	now    func() time.Time

	mu   sync.Mutex
	seen map[string][]Result
}

// NewRouter builds a router.
func NewRouter(secret string, venues []Venue) *Router {
	return &Router{secret: []byte(secret), venues: venues, now: time.Now, seen: map[string][]Result{}}
}

type clearancePayload struct {
	BasketID   string `json:"basket_id"`
	ClientID   string `json:"client_id"`
	LegsSHA256 string `json:"legs_sha256"`
	Exp        int64  `json:"exp"`
}

// LegsDigest must produce the same value as security.legs_digest in the Python backend.
func LegsDigest(legs []Leg) string {
	lines := make([]string, len(legs))
	for i, leg := range legs {
		paise := int64(math.RoundToEven(leg.Amount * 100))
		lines[i] = fmt.Sprintf("%s|%s|%s|%d", leg.LegID, leg.Side, leg.Code, paise)
	}
	sum := sha256.Sum256([]byte(strings.Join(lines, "\n")))
	return hex.EncodeToString(sum[:])
}

// Verify checks signature, expiry, basket identity and basket contents.
func (r *Router) Verify(b Basket) error {
	parts := strings.Split(b.Clearance, ".")
	if len(parts) != 2 {
		return ErrMalformed
	}
	mac := hmac.New(sha256.New, r.secret)
	mac.Write([]byte(parts[0]))
	expected := hex.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(expected), []byte(parts[1])) {
		return ErrBadSignature
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return ErrMalformed
	}
	var payload clearancePayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return ErrMalformed
	}
	if payload.Exp < r.now().Unix() {
		return ErrExpired
	}
	if payload.BasketID != b.BasketID {
		return ErrWrongBasket
	}
	if payload.LegsSHA256 != LegsDigest(b.Legs) {
		return ErrChanged
	}
	return nil
}

// Select picks the fastest healthy venue for an instrument kind.
func (r *Router) Select(kind string) (Venue, error) {
	var best Venue
	for _, v := range r.venues {
		if v.Supports(kind) && v.Healthy() && (best == nil || v.ExpectedLatency() < best.ExpectedLatency()) {
			best = v
		}
	}
	if best == nil {
		return nil, fmt.Errorf("%w: %s", ErrNoRoute, kind)
	}
	return best, nil
}

// Submit verifies a basket and routes its legs concurrently. A repeated basket
// returns the original acknowledgements, so a retry can never double-execute.
func (r *Router) Submit(ctx context.Context, b Basket) ([]Result, error) {
	if err := r.Verify(b); err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if prior, ok := r.seen[b.BasketID]; ok {
		return prior, nil
	}

	selected := make([]Venue, len(b.Legs))
	for i, leg := range b.Legs {
		venue, err := r.Select(leg.Kind)
		if err != nil {
			return nil, err
		}
		selected[i] = venue
	}

	results := make([]Result, len(b.Legs))
	errs := make([]error, len(b.Legs))
	var wg sync.WaitGroup
	for i, leg := range b.Legs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			start := time.Now()
			ref, err := selected[i].Place(ctx, b.BasketID, leg)
			if err != nil {
				errs[i] = err
				return
			}
			results[i] = Result{
				LegID: leg.LegID, Venue: selected[i].Name(), VenueRef: ref, Status: "filled",
				LatencyMs: math.Round(float64(time.Since(start).Microseconds())/100) / 10,
			}
		}()
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrNoRoute, err)
	}
	r.seen[b.BasketID] = results
	return results, nil
}

// VenueStatus reports venue health, sorted by name.
func (r *Router) VenueStatus() []map[string]any {
	rows := make([]map[string]any, 0, len(r.venues))
	for _, v := range r.venues {
		rows = append(rows, map[string]any{"name": v.Name(), "healthy": v.Healthy(), "expected_latency_ms": v.ExpectedLatency().Milliseconds()})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i]["name"].(string) < rows[j]["name"].(string) })
	return rows
}
