package auth

import (
	"strings"
	"testing"
)

func TestEncryptAndDecryptSecret(t *testing.T) {
	seed := "test-auth-secret-123"
	plain := "ya29.a0AfH6SMC_example_access_token"

	enc, err := EncryptSecret(seed, plain)
	if err != nil {
		t.Fatalf("EncryptSecret failed: %v", err)
	}
	if !strings.HasPrefix(enc, "enc:v1:") || strings.Contains(enc, plain) {
		t.Fatalf("unexpected encrypted format: %s", enc)
	}

	got, err := DecryptSecret(seed, enc)
	if err != nil {
		t.Fatalf("DecryptSecret failed: %v", err)
	}
	if got != plain {
		t.Fatalf("expected %q, got %q", plain, got)
	}

	// Legacy plaintext compatibility
	legacy, err := DecryptSecret(seed, "legacy-plain-token")
	if err != nil || legacy != "legacy-plain-token" {
		t.Fatalf("expected legacy passthrough, got %q err=%v", legacy, err)
	}

	// Wrong key fails cleanly
	if _, err := DecryptSecret("wrong-seed", enc); err == nil {
		t.Fatal("expected decryption failure with wrong seed")
	}
}
