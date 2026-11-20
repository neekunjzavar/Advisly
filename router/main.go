// Command router is the fast execution router.
//
// It accepts a basket only with a clearance signed by the compliance gatekeeper,
// verifies that clearance independently, and fans each leg out to a venue
// concurrently. Venues are sandbox simulators behind a small interface. The router
// has no way to create a clearance, so a compromise of the agent layer's LLM cannot
// produce an executable order.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	secret := os.Getenv("CLEARANCE_SECRET")
	if secret == "" {
		log.Fatal("CLEARANCE_SECRET is required")
	}
	port := os.Getenv("ROUTER_PORT")
	if port == "" {
		port = "8090"
	}
	addr := os.Getenv("ROUTER_ADDR")
	if addr == "" {
		addr = "127.0.0.1:" + port
	}

	server := &http.Server{
		Addr:              addr,
		Handler:           NewServer(NewRouter(secret, DefaultVenues())).Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      30 * time.Second,
	}

	go func() {
		log.Printf("router listening on %s", addr)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = server.Shutdown(ctx)
}

// Server exposes the router over HTTP.
type Server struct{ router *Router }

// NewServer wraps a router.
func NewServer(r *Router) *Server { return &Server{router: r} }

// Handler returns the HTTP routes.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /v1/venues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, s.router.VenueStatus())
	})
	mux.HandleFunc("POST /v1/baskets", s.submit)
	return mux
}

func (s *Server) submit(w http.ResponseWriter, r *http.Request) {
	var basket Basket
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&basket); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON"})
		return
	}
	results, err := s.router.Submit(r.Context(), basket)
	switch {
	case errors.Is(err, ErrNoRoute):
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
	case err != nil:
		log.Printf("basket %q rejected: %v", basket.BasketID, err)
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusOK, map[string]any{"basket_id": basket.BasketID, "results": results})
	}
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
