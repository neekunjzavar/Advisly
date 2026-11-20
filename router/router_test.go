package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

const testSecret = "test-secret"

var testLegs = []Leg{
	{LegID: "a", Side: "sell", Code: "KON-MC-D", Amount: 250000.0, Kind: "mutual_fund"},
	{LegID: "b", Side: "buy", Code: "VIN-EQ", Amount: 1234.56, Kind: "equity"},
}

func clearance(t *testing.T, secret, basket string, legs []Leg, exp int64) string {
	t.Helper()
	raw, _ := json.Marshal(clearancePayload{BasketID: basket, ClientID: "c", LegsSHA256: LegsDigest(legs), Exp: exp})
	body := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(body))
	return body + "." + hex.EncodeToString(mac.Sum(nil))
}

func future() int64 { return time.Now().Add(time.Minute).Unix() }

func TestVerifyRejections(t *testing.T) {
	r := NewRouter(testSecret, DefaultVenues())
	good := clearance(t, testSecret, "b1", testLegs, future())
	cases := []struct {
		name   string
		basket Basket
		want   error
	}{
		{"missing", Basket{BasketID: "b1", Legs: testLegs}, ErrMalformed},
		{"garbage", Basket{BasketID: "b1", Clearance: "abc", Legs: testLegs}, ErrMalformed},
		{"forged", Basket{BasketID: "b1", Clearance: clearance(t, "attacker", "b1", testLegs, future()), Legs: testLegs}, ErrBadSignature},
		{"expired", Basket{BasketID: "b1", Clearance: clearance(t, testSecret, "b1", testLegs, 1), Legs: testLegs}, ErrExpired},
		{"other basket", Basket{BasketID: "b2", Clearance: good, Legs: testLegs}, ErrWrongBasket},
		{"altered amount", Basket{BasketID: "b1", Clearance: good, Legs: []Leg{{LegID: "a", Side: "sell", Code: "KON-MC-D", Amount: 999999, Kind: "mutual_fund"}, testLegs[1]}}, ErrChanged},
		{"extra leg", Basket{BasketID: "b1", Clearance: good, Legs: append(append([]Leg{}, testLegs...), Leg{LegID: "c", Side: "buy", Code: "X", Amount: 1, Kind: "equity"})}, ErrChanged},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if _, err := r.Submit(context.Background(), c.basket); !errors.Is(err, c.want) {
				t.Fatalf("got %v, want %v", err, c.want)
			}
		})
	}
}

func TestSubmitRoutesEachLeg(t *testing.T) {
	r := NewRouter(testSecret, DefaultVenues())
	results, err := r.Submit(context.Background(), Basket{BasketID: "b1", Clearance: clearance(t, testSecret, "b1", testLegs, future()), Legs: testLegs})
	if err != nil {
		t.Fatal(err)
	}
	if results[0].Venue != "BSE_STAR_MF" || results[1].Venue != "BROKER_ALPHA" {
		t.Fatalf("unexpected venues: %+v", results)
	}
	for _, res := range results {
		if res.Status != "filled" || res.VenueRef == "" {
			t.Fatalf("bad result %+v", res)
		}
	}
}

func TestRepeatedBasketDoesNotDoubleExecute(t *testing.T) {
	var placed int
	var mu sync.Mutex
	venue := &countingVenue{simulatedVenue{"BSE_STAR_MF", kinds("mutual_fund", "equity"), time.Millisecond, true}, &placed, &mu}
	r := NewRouter(testSecret, []Venue{venue})
	basket := Basket{BasketID: "b1", Clearance: clearance(t, testSecret, "b1", testLegs, future()), Legs: testLegs}

	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := r.Submit(context.Background(), basket); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if placed != len(testLegs) {
		t.Fatalf("placed %d orders, want %d", placed, len(testLegs))
	}
}

type countingVenue struct {
	simulatedVenue
	count *int
	mu    *sync.Mutex
}

func (v *countingVenue) Place(ctx context.Context, basket string, leg Leg) (string, error) {
	v.mu.Lock()
	*v.count++
	v.mu.Unlock()
	return v.simulatedVenue.Place(ctx, basket, leg)
}

func TestFailsOverWhenVenueIsDown(t *testing.T) {
	venues := DefaultVenues()
	venues[0].(*simulatedVenue).healthy = false
	v, err := NewRouter(testSecret, venues).Select("mutual_fund")
	if err != nil || v.Name() != "NSE_NMF_II" {
		t.Fatalf("got %v, %v", v, err)
	}
}

func TestNoVenueIsAnError(t *testing.T) {
	if _, err := NewRouter(testSecret, nil).Select("mutual_fund"); !errors.Is(err, ErrNoRoute) {
		t.Fatalf("got %v", err)
	}
}

func TestHTTPRejectsUnclearedBasketWith403(t *testing.T) {
	srv := httptest.NewServer(NewServer(NewRouter(testSecret, DefaultVenues())).Handler())
	defer srv.Close()
	body, _ := json.Marshal(Basket{BasketID: "b1", Legs: testLegs})
	resp, err := http.Post(srv.URL+"/v1/baskets", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status %d", resp.StatusCode)
	}
}
