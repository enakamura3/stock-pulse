package csvutil

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestReadRecords(t *testing.T) {
	t.Run("semicolon CSV", func(t *testing.T) {
		records, err := ReadRecords(strings.NewReader("a;b\n1;2\n"))
		assert.NoError(t, err)
		assert.Equal(t, [][]string{{"a", "b"}, {"1", "2"}}, records)
	})

	t.Run("comma CSV single column fallback", func(t *testing.T) {
		records, err := ReadRecords(strings.NewReader("a,b\n1,2\n"))
		assert.NoError(t, err)
		assert.Equal(t, [][]string{{"a", "b"}, {"1", "2"}}, records)
	})

	t.Run("semicolon quote error falls back to comma", func(t *testing.T) {
		records, err := ReadRecords(strings.NewReader("1,\"a,b\"\n2,3\n"))
		assert.NoError(t, err)
		assert.Equal(t, [][]string{{"1", "a,b"}, {"2", "3"}}, records)
	})

	t.Run("invalid CSV on both delimiters", func(t *testing.T) {
		_, err := ReadRecords(strings.NewReader("\"unclosed"))
		assert.ErrorContains(t, err, "erro ao ler arquivo CSV")
	})

	t.Run("empty CSV", func(t *testing.T) {
		_, err := ReadRecords(strings.NewReader(""))
		assert.ErrorContains(t, err, "arquivo CSV vazio")
	})
}

func TestParseFloat(t *testing.T) {
	cases := []struct {
		input string
		want  float64
	}{
		{"R$ 1.234,56", 1234.56},
		{"US$ 1,234.56", 1234.56},
		{"35,50", 35.50},
		{"35.50", 35.50},
		{"110%", 110.0},
		{"-10,25", -10.25},
		{"1\u00a0000,00", 1000.0},
	}

	for _, tc := range cases {
		got, err := ParseFloat(tc.input)
		assert.NoError(t, err, tc.input)
		assert.InDelta(t, tc.want, got, 1e-6, tc.input)
	}

	_, err := ParseFloat("invalid")
	assert.Error(t, err)
}

func TestParseDate(t *testing.T) {
	dISO, err := ParseDate("2026-03-15")
	assert.NoError(t, err)
	assert.Equal(t, time.Date(2026, 3, 15, 0, 0, 0, 0, time.UTC), dISO)

	dBR, err := ParseDate(" 15/03/2026 ")
	assert.NoError(t, err)
	assert.Equal(t, time.Date(2026, 3, 15, 0, 0, 0, 0, time.UTC), dBR)

	_, err = ParseDate("invalid")
	assert.Error(t, err)
}
