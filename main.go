package main

import (
	"fmt"
	"net/http"
	"os"
	"strings"
)

func main() {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	// Hanya sajikan file antarmuka, bukan seluruh isi folder
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// Browser selalu mengambil file terbaru
		w.Header().Set("Cache-Control", "no-store")
		switch r.URL.Path {
		case "/":
			http.ServeFile(w, r, "index.html")
		case "/app.js", "/style.css":
			http.ServeFile(w, r, r.URL.Path[1:])
		default:
			http.NotFound(w, r)
		}
	})

	fmt.Printf("Monitoring Tiket Pending berjalan di http://localhost:%s\n", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		fmt.Printf("Server gagal: %v\n", err)
		os.Exit(1)
	}
}
