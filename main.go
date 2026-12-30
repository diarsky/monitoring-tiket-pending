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

	fs := http.FileServer(http.Dir("."))
	http.Handle("/", fs)

	fmt.Printf("Monitoring Tiket Pending berjalan di http://localhost:%s\n", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		fmt.Printf("Server gagal: %v\n", err)
		os.Exit(1)
	}
}
