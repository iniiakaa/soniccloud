package storage

import (
	"bytes"
	"context"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	"soniccloud/backend/internal/config"
)

var ErrNotConfigured = errors.New("storage configuration missing")

// Client wraps S3 operations against the private Railway Storage Bucket.
type Client struct {
	bucket    string
	s3        *s3.Client
	presigner *s3.PresignClient
}

// New creates a storage client when all required S3 variables are present.
func New(ctx context.Context, cfg config.Config) (*Client, error) {
	if cfg.S3Bucket == "" || cfg.S3Endpoint == "" || cfg.S3AccessKeyID == "" || cfg.S3SecretAccessKey == "" {
		return nil, nil
	}
	// Guard against placeholder values left over from .env.example.
	if strings.Contains(cfg.S3Bucket, "your-railway-bucket") || strings.Contains(cfg.S3AccessKeyID, "your-access-key") {
		return nil, nil
	}

	awsCfg, err := awsconfig.LoadDefaultConfig(
		ctx,
		awsconfig.WithRegion(cfg.S3Region),
		awsconfig.WithCredentialsProvider(credentials.NewStaticCredentialsProvider(
			cfg.S3AccessKeyID,
			cfg.S3SecretAccessKey,
			"",
		)),
	)
	if err != nil {
		return nil, err
	}

	s3Client := s3.NewFromConfig(awsCfg, func(o *s3.Options) {
		o.BaseEndpoint = aws.String(cfg.S3Endpoint)
		o.UsePathStyle = false
	})

	return &Client{
		bucket:    cfg.S3Bucket,
		s3:        s3Client,
		presigner: s3.NewPresignClient(s3Client),
	}, nil
}

// Upload stores an object in the bucket with the given content type.
func (c *Client) Upload(ctx context.Context, key string, body []byte, contentType string) error {
	if c == nil {
		return ErrNotConfigured
	}
	_, err := c.s3.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(c.bucket),
		Key:         aws.String(key),
		Body:        bytes.NewReader(body),
		ContentType: aws.String(contentType),
	})
	return err
}

// CreateReadURL generates a short-lived presigned GET URL for private playback or cover display.
func (c *Client) CreateReadURL(ctx context.Context, key string, expiresIn time.Duration) (string, error) {
	if c == nil {
		return "", ErrNotConfigured
	}
	out, err := c.presigner.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(c.bucket),
		Key:    aws.String(key),
	}, s3.WithPresignExpires(expiresIn))
	if err != nil {
		return "", err
	}
	return out.URL, nil
}

// Delete removes an object from the bucket.
func (c *Client) Delete(ctx context.Context, key string) error {
	if c == nil {
		return ErrNotConfigured
	}
	_, err := c.s3.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(c.bucket),
		Key:    aws.String(key),
	})
	return err
}

// Move copies an object to destinationKey and deletes sourceKey.
func (c *Client) Move(ctx context.Context, sourceKey, destinationKey string) error {
	if c == nil {
		return ErrNotConfigured
	}
	segments := strings.Split(sourceKey, "/")
	for i, seg := range segments {
		segments[i] = url.PathEscape(seg)
	}
	copySource := c.bucket + "/" + strings.Join(segments, "/")

	_, err := c.s3.CopyObject(ctx, &s3.CopyObjectInput{
		Bucket:     aws.String(c.bucket),
		Key:        aws.String(destinationKey),
		CopySource: aws.String(copySource),
	})
	if err != nil {
		return err
	}
	return c.Delete(ctx, sourceKey)
}
