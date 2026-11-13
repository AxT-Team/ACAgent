package procmon

import (
	"errors"
	"fmt"
	"strings"
)

const (
	MinIntervalS = 15
	MaxIntervalS = 3600
	maxTempDirs  = 16
)

// Config is the server-side process monitoring setup. Hosts still have to
// enable deep.processes locally before they report anything.
type Config struct {
	Enabled   bool     `json:"enabled"`
	Agents    []string `json:"agents"` // empty means every host
	IntervalS uint32   `json:"interval_s"`
	// AutoBaseline turns a host's first report into its whitelist.
	AutoBaseline  bool     `json:"auto_baseline"`
	DetectNew     bool     `json:"detect_new"`
	DetectTemp    bool     `json:"detect_temp"`
	DetectDeleted bool     `json:"detect_deleted"`
	TempDirs      []string `json:"temp_dirs"`
	// CPUPercent uses top's scale: one busy core is 100. Zero disables it.
	CPUPercent float64 `json:"cpu_percent"`
	// MemPercent is resident memory as a share of the host's total memory.
	MemPercent float64 `json:"mem_percent"`
	// Sustain is how many consecutive reports must exceed a usage limit.
	Sustain int `json:"sustain"`
}

func DefaultConfig() Config {
	return Config{
		Enabled:       true,
		Agents:        []string{},
		IntervalS:     60,
		AutoBaseline:  true,
		DetectNew:     true,
		DetectTemp:    true,
		DetectDeleted: true,
		TempDirs:      []string{"/tmp/", "/var/tmp/", "/dev/shm/", "/run/shm/", "C:/Windows/Temp/", "*/AppData/Local/Temp/"},
		CPUPercent:    90,
		MemPercent:    30,
		Sustain:       3,
	}
}

func (c *Config) Validate() error {
	if c.Agents == nil {
		c.Agents = []string{}
	}
	if c.IntervalS == 0 {
		c.IntervalS = 60
	}
	if c.IntervalS < MinIntervalS || c.IntervalS > MaxIntervalS {
		return fmt.Errorf("上报间隔为 %d–%d 秒", MinIntervalS, MaxIntervalS)
	}
	if c.CPUPercent < 0 || c.CPUPercent > 100_000 {
		return errors.New("CPU 阈值无效")
	}
	if c.MemPercent < 0 || c.MemPercent > 100 {
		return errors.New("内存阈值为 0–100%")
	}
	if c.Sustain <= 0 {
		c.Sustain = 1
	}
	c.Sustain = min(c.Sustain, 60)
	if len(c.TempDirs) > maxTempDirs {
		return fmt.Errorf("临时目录最多 %d 个", maxTempDirs)
	}
	dirs := []string{}
	for _, d := range c.TempDirs {
		d = strings.TrimSpace(d)
		if d == "" {
			continue
		}
		if len(d) > 256 || hasControl(d) {
			return fmt.Errorf("临时目录 %q 无效", d)
		}
		dirs = append(dirs, d)
	}
	c.TempDirs = dirs
	return nil
}

func hasControl(s string) bool {
	for _, r := range s {
		if r < 0x20 || r == 0x7f {
			return true
		}
	}
	return false
}
