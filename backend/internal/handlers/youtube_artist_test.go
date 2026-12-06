package handlers

import (
	"encoding/json"
	"testing"
)

func TestExtractArtistProfileAndReleasesFromInnerTube(t *testing.T) {
	sample := `{
		"header": {
			"musicImmersiveHeaderRenderer": {
				"title": { "runs": [{ "text": "Hindia" }] },
				"description": { "runs": [{ "text": "Musisi alternatif asal Jakarta." }] },
				"subscriptionButton": {
					"subscribeButtonRenderer": {
						"longSubscriberCountText": { "runs": [{ "text": "1,4 jt pelanggan" }] }
					}
				},
				"thumbnail": {
					"musicThumbnailRenderer": {
						"thumbnail": {
							"thumbnails": [
								{ "url": "https://lh3.googleusercontent.com/hindia-small" },
								{ "url": "https://lh3.googleusercontent.com/hindia-large" }
							]
						}
					}
				}
			}
		},
		"contents": {
			"items": [
				{
					"musicResponsiveListItemRenderer": {
						"playlistItemData": { "videoId": "dQw4w9WgXcQ" },
						"flexColumns": [
							{ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Evaluasi" }] } } },
							{ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Hindia" }, { "text": " • " }, { "text": "3:14" }] } } }
						]
					}
				},
				{
					"musicTwoRowItemRenderer": {
						"title": { "runs": [{ "text": "Menari Dengan Bayangan" }] },
						"subtitle": { "runs": [{ "text": "Album • 2019" }] },
						"navigationEndpoint": {
							"browseEndpoint": { "browseId": "MPREb_testAlbum123" }
						},
						"thumbnailRenderer": {
							"musicThumbnailRenderer": {
								"thumbnail": {
									"thumbnails": [{ "url": "https://lh3.googleusercontent.com/mdb-cover" }]
								}
							}
						}
					}
				}
			]
		}
	}`

	var root any
	if err := json.Unmarshal([]byte(sample), &root); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}

	prof := ExtractArtistProfileFromInnerTube(root, "Hindia", "UC1234567890abcd")
	if prof.Name != "Hindia" {
		t.Fatalf("expected Hindia, got %q", prof.Name)
	}
	if prof.Subscribers != "1,4 jt pelanggan" {
		t.Fatalf("expected subscribers text, got %q", prof.Subscribers)
	}
	if prof.AvatarURL != "https://lh3.googleusercontent.com/hindia-large" {
		t.Fatalf("expected largest thumbnail, got %q", prof.AvatarURL)
	}
	if len(prof.Songs) != 1 || prof.Songs[0].Title != "Evaluasi" {
		t.Fatalf("expected 1 song Evaluasi, got %+v", prof.Songs)
	}
	if len(prof.Releases) != 1 || prof.Releases[0].BrowseID != "MPREb_testAlbum123" || prof.Releases[0].Year != "2019" || prof.Releases[0].Type != "Album" {
		t.Fatalf("unexpected releases: %+v", prof.Releases)
	}
}
