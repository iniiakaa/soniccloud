package handlers

import "testing"

func TestParseISO8601Duration(t *testing.T) {
	cases := map[string]int{
		"PT3M45S":   225,
		"PT1H2M10S": 3730,
		"PT45S":     45,
		"PT4M":      240,
		"":          0,
	}
	for input, want := range cases {
		if got := ParseISO8601Duration(input); got != want {
			t.Fatalf("ParseISO8601Duration(%q) = %d, want %d", input, got, want)
		}
	}
}
