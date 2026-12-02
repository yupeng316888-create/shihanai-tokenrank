package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const collectorVersion = "1.0.0"

type Config struct {
	Server     string `json:"server"`
	MemberID   string `json:"memberId"`
	APIKey     string `json:"apiKey"`
	GatewayKey string `json:"gatewayKey"`
	DeviceID   string `json:"deviceId"`
	UpdatedAt  string `json:"updatedAt,omitempty"`
}

type SequenceState struct {
	LastAttempt int64 `json:"lastAttempt"`
}

type LastSyncState struct {
	SyncedAt    string `json:"syncedAt"`
	Rows        int    `json:"rows"`
	TotalTokens int64  `json:"totalTokens"`
	Version     string `json:"clientVersion"`
}

type CollectRequest struct {
	MemberID      string     `json:"memberId"`
	APIKey        string     `json:"apiKey"`
	DeviceID      string     `json:"deviceId"`
	ClientVersion string     `json:"clientVersion"`
	WindowStart   string     `json:"windowStart"`
	SnapshotSeq   int64      `json:"snapshotSeq"`
	SnapshotID    string     `json:"snapshotId"`
	Rows          []UsageRow `json:"rows"`
}

type CollectResponse struct {
	OK       bool   `json:"ok"`
	Accepted int    `json:"accepted"`
	SyncedAt string `json:"syncedAt"`
	Stale    bool   `json:"stale"`
	Error    string `json:"error"`
}

func configDir() (string, error) {
	if custom := strings.TrimSpace(os.Getenv("WZRANK_HOME")); custom != "" {
		return custom, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".wenzhou-token-rank"), nil
}

func randomHex(nBytes int) string {
	buf := make([]byte, nBytes)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func writeJSONAtomic(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func loadConfig(dir string) (*Config, error) {
	cfgPath := filepath.Join(dir, "config.json")
	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		// Fallback to legacy path if primary does not exist
		home, herr := os.UserHomeDir()
		if herr == nil {
			legacy := filepath.Join(home, ".local", "share", "wenzhou-token-rank", "config.json")
			if lraw, lerr := os.ReadFile(legacy); lerr == nil {
				raw = lraw
				err = nil
			}
		}
	}
	if err != nil {
		return nil, errors.New("未找到已保存的接入凭证，请回到榜单复制专属接入命令")
	}
	var cfg Config
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, fmt.Errorf("配置文件格式无效: %w", err)
	}
	if cfg.Server == "" || cfg.MemberID == "" || cfg.APIKey == "" {
		return nil, errors.New("接入凭证不完整，请回到榜单重新复制专属接入命令")
	}
	if cfg.DeviceID == "" {
		cfg.DeviceID = randomHex(16)
		_ = writeJSONAtomic(cfgPath, cfg)
	}
	return &cfg, nil
}

func nextSnapshotSeq(dir string) int64 {
	seqPath := filepath.Join(dir, "sequence.json")
	var state SequenceState
	if raw, err := os.ReadFile(seqPath); err == nil {
		_ = json.Unmarshal(raw, &state)
	}
	nowMs := time.Now().UnixMilli()
	seq := nowMs
	if state.LastAttempt >= seq {
		seq = state.LastAttempt + 1
	}
	state.LastAttempt = seq
	_ = writeJSONAtomic(seqPath, state)
	return seq
}

func cmdConnect(args []string) error {
	fs := flag.NewFlagSet("connect", flag.ExitOnError)
	server := fs.String("server", "", "榜单服务端地址")
	memberID := fs.String("member-id", "", "成员 ID")
	apiKey := fs.String("api-key", "", "上报私钥")
	gatewayKey := fs.String("gateway-key", "shihanai-tokenrank-v1", "网关标识")
	_ = fs.Parse(args)

	if strings.TrimSpace(*server) == "" || strings.TrimSpace(*memberID) == "" || strings.TrimSpace(*apiKey) == "" {
		return errors.New("接入参数不完整，请回到榜单重新复制专属接入命令")
	}

	dir, err := configDir()
	if err != nil {
		return err
	}

	deviceID := randomHex(16)
	if existing, err := loadConfig(dir); err == nil && existing.DeviceID != "" {
		deviceID = existing.DeviceID
	}

	cfg := Config{
		Server:     strings.TrimRight(strings.TrimSpace(*server), "/"),
		MemberID:   strings.TrimSpace(*memberID),
		APIKey:     strings.TrimSpace(*apiKey),
		GatewayKey: strings.TrimSpace(*gatewayKey),
		DeviceID:   deviceID,
		UpdatedAt:  time.Now().UTC().Format(time.RFC3339),
	}
	if err := writeJSONAtomic(filepath.Join(dir, "config.json"), cfg); err != nil {
		return err
	}
	fmt.Println("✓ 专属凭证已保存")
	return nil
}

func cmdPreview(args []string) error {
	fs := flag.NewFlagSet("preview", flag.ExitOnError)
	asJSON := fs.Bool("json", false, "以 JSON 输出")
	_ = fs.Parse(args)

	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	rows := scanAllTools(home)
	var total int64
	tools := make(map[string]int64)
	for _, r := range rows {
		sum := r.InputTokens + r.OutputTokens + r.CacheReadTokens + r.CacheWriteTokens
		total += sum
		tools[r.Tool] += sum
	}
	if *asJSON {
		out := map[string]any{
			"version":     collectorVersion,
			"rows":        rows,
			"totalTokens": total,
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(out)
	}
	fmt.Printf("温州 Token Rank 本地扫描预览（v%s）\n", collectorVersion)
	fmt.Printf("记录条数: %d | 合计 Token: %d\n", len(rows), total)
	for t, v := range tools {
		fmt.Printf("  - %s: %d\n", t, v)
	}
	return nil
}

func cmdUpload() error {
	dir, err := configDir()
	if err != nil {
		return err
	}
	cfg, err := loadConfig(dir)
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}

	rows := scanAllTools(home)
	today := time.Now().In(shanghaiTZ).Format("2006-01-02")
	windowStart := today
	var totalTokens int64
	toolSet := make(map[string]struct{})
	for _, r := range rows {
		if r.Date < windowStart {
			windowStart = r.Date
		}
		totalTokens += r.InputTokens + r.OutputTokens + r.CacheReadTokens + r.CacheWriteTokens
		toolSet[r.Tool] = struct{}{}
	}

	// Cap to 2000 most recent rows if a machine has massive multi-year history
	if len(rows) > 2000 {
		rows = rows[len(rows)-2000:]
		windowStart = rows[0].Date
	}

	seq := nextSnapshotSeq(dir)
	reqBody := CollectRequest{
		MemberID:      cfg.MemberID,
		APIKey:        cfg.APIKey,
		DeviceID:      cfg.DeviceID,
		ClientVersion: collectorVersion,
		WindowStart:   windowStart,
		SnapshotSeq:   seq,
		SnapshotID:    randomHex(16),
		Rows:          rows,
	}
	payload, err := json.Marshal(reqBody)
	if err != nil {
		return err
	}

	endpoint := strings.TrimRight(cfg.Server, "/") + "/openapi/collect"
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "wzrank/"+collectorVersion)
	if cfg.GatewayKey != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.GatewayKey)
	}

	client := &http.Client{Timeout: 45 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("连接榜单失败: %w", err)
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	var receipt CollectResponse
	_ = json.Unmarshal(respBytes, &receipt)

	if resp.StatusCode < 200 || resp.StatusCode >= 300 || !receipt.OK {
		msg := receipt.Error
		if msg == "" {
			msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return fmt.Errorf("上报未通过: %s", msg)
	}

	_ = writeJSONAtomic(filepath.Join(dir, "last-sync.json"), LastSyncState{
		SyncedAt:    receipt.SyncedAt,
		Rows:        len(rows),
		TotalTokens: totalTokens,
		Version:     collectorVersion,
	})

	if len(rows) == 0 {
		fmt.Println("✓ 自动同步成功（已绑定设备，但本机暂未扫描到 Codex / Claude Code / Gemini / Cursor / WorkBuddy 等本地 AI 工具日志）")
		return nil
	}

	tools := make([]string, 0, len(toolSet))
	for t := range toolSet {
		tools = append(tools, t)
	}
	fmt.Printf("✓ 自动同步成功：上报 %d 条记录（%s），合计 %d tokens\n", len(rows), strings.Join(tools, " / "), totalTokens)
	return nil
}

func cmdStatus() error {
	dir, err := configDir()
	if err != nil {
		return err
	}
	cfg, err := loadConfig(dir)
	if err != nil {
		return err
	}
	fmt.Printf("温州 Token Rank 自动采集器 v%s\n", collectorVersion)
	fmt.Printf("榜单地址: %s\n", cfg.Server)
	fmt.Printf("设备标识: %s\n", cfg.DeviceID)
	if raw, err := os.ReadFile(filepath.Join(dir, "last-sync.json")); err == nil {
		var s LastSyncState
		if json.Unmarshal(raw, &s) == nil && s.SyncedAt != "" {
			fmt.Printf("最近同步: %s（%d 条记录，合计 %d tokens）\n", s.SyncedAt, s.Rows, s.TotalTokens)
		}
	}
	return nil
}

func main() {
	if len(os.Args) < 2 {
		fmt.Printf("wzrank v%s — 温州 Token Rank 独立采集器\n用法: wzrank <connect|upload|preview|status|version>\n", collectorVersion)
		os.Exit(1)
	}
	var err error
	switch os.Args[1] {
	case "connect":
		err = cmdConnect(os.Args[2:])
	case "upload":
		err = cmdUpload()
	case "preview":
		err = cmdPreview(os.Args[2:])
	case "status":
		err = cmdStatus()
	case "version", "-v", "--version":
		fmt.Printf("wzrank %s\n", collectorVersion)
	default:
		err = fmt.Errorf("未知子命令: %s", os.Args[1])
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "错误: %v\n", err)
		os.Exit(1)
	}
}
