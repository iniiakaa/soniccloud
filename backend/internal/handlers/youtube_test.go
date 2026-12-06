package handlers

import "testing"

func TestExtractYouTubeVideoID(t *testing.T) {
	cases := map[string]string{
		"dQw4w9WgXcQ":                                           "dQw4w9WgXcQ",
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ":           "dQw4w9WgXcQ",
		"https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD": "dQw4w9WgXcQ",
		"https://youtu.be/dQw4w9WgXcQ?si=abc":                   "dQw4w9WgXcQ",
		"https://www.youtube.com/shorts/dQw4w9WgXcQ":            "dQw4w9WgXcQ",
		"not a url":                                             "",
	}
	for input, want := range cases {
		if got := ExtractYouTubeVideoID(input); got != want {
			t.Fatalf("ExtractYouTubeVideoID(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestExtractSearchResultsFromInnerTube(t *testing.T) {
	sample := map[string]any{
		"contents": map[string]any{
			"sectionListRenderer": map[string]any{
				"contents": []any{
					map[string]any{
						"videoRenderer": map[string]any{
							"videoId": "jfKfPfyJRdk",
							"title": map[string]any{
								"runs": []any{map[string]any{"text": "lofi hip hop radio"}},
							},
							"ownerText": map[string]any{
								"runs": []any{map[string]any{"text": "Lofi Girl"}},
							},
							"lengthText": map[string]any{
								"simpleText": "3:45",
							},
						},
					},
				},
			},
		},
	}

	items := ExtractSearchResultsFromInnerTube(sample, 10)
	if len(items) != 1 {
		t.Fatalf("expected 1 result, got %d", len(items))
	}
	if items[0].VideoID != "jfKfPfyJRdk" || items[0].DurationSeconds != 225 || items[0].Artist != "Lofi Girl" {
		t.Fatalf("unexpected parsed item: %+v", items[0])
	}
	if got := parseDurationClock("3.34"); got != 214 {
		t.Fatalf("expected 214 for 3.34, got %d", got)
	}
}

func TestExtractMusicResultsFromInnerTube(t *testing.T) {
	sample := map[string]any{
		"contents": []any{
			map[string]any{
				"musicResponsiveListItemRenderer": map[string]any{
					"overlay": map[string]any{
						"musicItemThumbnailOverlayRenderer": map[string]any{
							"content": map[string]any{
								"musicPlayButtonRenderer": map[string]any{
									"playNavigationEndpoint": map[string]any{
										"watchEndpoint": map[string]any{"videoId": "lYBUbBu4W08"},
									},
								},
							},
						},
					},
					"flexColumns": []any{
						map[string]any{
							"musicResponsiveListItemFlexColumnRenderer": map[string]any{
								"text": map[string]any{
									"runs": []any{map[string]any{"text": "Never Gonna Give You Up"}},
								},
							},
						},
						map[string]any{
							"musicResponsiveListItemFlexColumnRenderer": map[string]any{
								"text": map[string]any{
									"runs": []any{
										map[string]any{"text": "Rick Astley"},
										map[string]any{"text": " • "},
										map[string]any{"text": "Whenever You Need Somebody"},
										map[string]any{"text": " • "},
										map[string]any{"text": "3:34"},
									},
								},
							},
						},
					},
				},
			},
		},
	}

	items := ExtractMusicResultsFromInnerTube(sample, 10)
	if len(items) != 1 {
		t.Fatalf("expected 1 music item, got %d", len(items))
	}
	if items[0].VideoID != "lYBUbBu4W08" || items[0].Title != "Never Gonna Give You Up" || items[0].Artist != "Rick Astley" || items[0].DurationSeconds != 214 {
		t.Fatalf("unexpected music item: %+v", items[0])
	}
}

func TestExtractRadioResultsFromInnerTube(t *testing.T) {
	sample := map[string]any{
		"contents": []any{
			map[string]any{
				"playlistPanelVideoRenderer": map[string]any{
					"videoId": "seed1234567",
					"title":   map[string]any{"runs": []any{map[string]any{"text": "Seed Song"}}},
				},
			},
			map[string]any{
				"playlistPanelVideoRenderer": map[string]any{
					"videoId": "next1234567",
					"title":   map[string]any{"runs": []any{map[string]any{"text": "Next Radio Track"}}},
					"longBylineText": map[string]any{
						"runs": []any{
							map[string]any{"text": "Radio Artist"},
							map[string]any{"text": " • "},
							map[string]any{"text": "Album Name"},
						},
					},
					"lengthText": map[string]any{"simpleText": "4:05"},
				},
			},
		},
	}

	items := ExtractRadioResultsFromInnerTube(sample, map[string]bool{"seed1234567": true}, 10)
	if len(items) != 1 {
		t.Fatalf("expected 1 radio item after exclusion, got %d", len(items))
	}
	if items[0].VideoID != "next1234567" || items[0].Title != "Next Radio Track" || items[0].Artist != "Radio Artist" || items[0].DurationSeconds != 245 {
		t.Fatalf("unexpected radio item: %+v", items[0])
	}
}

func TestExtractGenresAndPlaylistIDFromInnerTube(t *testing.T) {
	genreSample := map[string]any{
		"contents": []any{
			map[string]any{
				"musicNavigationButtonRenderer": map[string]any{
					"buttonText": map[string]any{"runs": []any{map[string]any{"text": "Pop"}}},
					"clickCommand": map[string]any{
						"browseEndpoint": map[string]any{"params": "ggMPOg1uX1"},
					},
				},
			},
			map[string]any{
				"musicNavigationButtonRenderer": map[string]any{
					"buttonText": map[string]any{"runs": []any{map[string]any{"text": "Pop"}}},
					"clickCommand": map[string]any{
						"browseEndpoint": map[string]any{"params": "ggMPOg1uX1"},
					},
				},
			},
		},
	}
	genres := ExtractGenresFromInnerTube(genreSample)
	if len(genres) != 1 || genres[0].ID != "ggMPOg1uX1" || genres[0].Name != "Pop" {
		t.Fatalf("unexpected genres: %+v", genres)
	}

	chartSample := map[string]any{
		"contents": map[string]any{
			"musicTwoRowItemRenderer": map[string]any{
				"navigationEndpoint": map[string]any{
					"browseEndpoint": map[string]any{"browseId": "VLOLAK5uy_testplaylist"},
				},
			},
		},
	}
	if got := ExtractFirstBrowsePlaylistIDFromInnerTube(chartSample); got != "VLOLAK5uy_testplaylist" {
		t.Fatalf("expected VLOLAK5uy_testplaylist, got %q", got)
	}
}
