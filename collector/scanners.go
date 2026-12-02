package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

var shanghaiTZ = time.FixedZone("Asia/Shanghai", 8*3600)

type UsageRow struct {
	Date             string `json:"date"`
	Tool             string `json:"tool"`
	Model            string `json:"model"`
	InputTokens      int64  `json:"inputTokens"`
	OutputTokens     int64  `json:"outputTokens"`
	CacheReadTokens  int64  `json:"cacheReadTokens"`
	CacheWriteTokens int64  `json:"cacheWriteTokens"`
}

type usageKey struct {
	date  string
	tool  string
	model string
}

type Aggregator struct {
	data map[usageKey]*UsageRow
}

func NewAggregator() *Aggregator {
	return &Aggregator{data: make(map[usageKey]*UsageRow)}
}

func (a *Aggregator) Add(date, tool, model string, input, output, cacheRead, cacheWrite int64) {
	if !isValidDate(date) {
		return
	}
	if input < 0 {
		input = 0
	}
	if output < 0 {
		output = 0
	}
	if cacheRead < 0 {
		cacheRead = 0
	}
	if cacheWrite < 0 {
		cacheWrite = 0
	}
	if input+output+cacheRead+cacheWrite == 0 {
		return
	}
	tool = sanitizeName(tool, "其他", 80)
	model = sanitizeName(model, "其他模型", 160)
	k := usageKey{date: date, tool: tool, model: model}
	row, ok := a.data[k]
	if !ok {
		row = &UsageRow{Date: date, Tool: tool, Model: model}
		a.data[k] = row
	}
	row.InputTokens += input
	row.OutputTokens += output
	row.CacheReadTokens += cacheRead
	row.CacheWriteTokens += cacheWrite
}

func (a *Aggregator) Rows() []UsageRow {
	rows := make([]UsageRow, 0, len(a.data))
	for _, r := range a.data {
		if r.InputTokens+r.OutputTokens+r.CacheReadTokens+r.CacheWriteTokens > 0 {
			rows = append(rows, *r)
		}
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Date != rows[j].Date {
			return rows[i].Date < rows[j].Date
		}
		if rows[i].Tool != rows[j].Tool {
			return rows[i].Tool < rows[j].Tool
		}
		return rows[i].Model < rows[j].Model
	})
	return rows
}

var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func isValidDate(s string) bool {
	if !dateRe.MatchString(s) {
		return false
	}
	return s >= "2000-01-01" && s <= time.Now().In(shanghaiTZ).Add(24*time.Hour).Format("2006-01-02")
}

func sanitizeName(s, fallback string, maxLen int) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return fallback
	}
	if len(s) > maxLen {
		s = s[:maxLen]
	}
	return s
}

func parseDateFromTimestamp(v any, fallback time.Time) string {
	switch t := v.(type) {
	case string:
		s := strings.TrimSpace(t)
		if s == "" {
			return fallback.In(shanghaiTZ).Format("2006-01-02")
		}
		if len(s) == 10 && dateRe.MatchString(s) {
			return s
		}
		for _, layout := range []string{
			time.RFC3339Nano,
			time.RFC3339,
			"2006-01-02 15:04:05",
			"2006-01-02T15:04:05",
		} {
			if parsed, err := time.Parse(layout, s); err == nil {
				return parsed.In(shanghaiTZ).Format("2006-01-02")
			}
		}
		if n, err := strconv.ParseInt(s, 10, 64); err == nil {
			return dateFromUnix(n, fallback)
		}
	case float64:
		return dateFromUnix(int64(t), fallback)
	case json.Number:
		if n, err := t.Int64(); err == nil {
			return dateFromUnix(n, fallback)
		}
	}
	return fallback.In(shanghaiTZ).Format("2006-01-02")
}

func dateFromUnix(n int64, fallback time.Time) string {
	if n <= 0 {
		return fallback.In(shanghaiTZ).Format("2006-01-02")
	}
	if n > 1_000_000_000_000 {
		return time.UnixMilli(n).In(shanghaiTZ).Format("2006-01-02")
	}
	return time.Unix(n, 0).In(shanghaiTZ).Format("2006-01-02")
}

func toInt64(v any) int64 {
	switch n := v.(type) {
	case float64:
		if n > 0 {
			return int64(n)
		}
	case int64:
		if n > 0 {
			return n
		}
	case int:
		if n > 0 {
			return int64(n)
		}
	case json.Number:
		if val, err := n.Int64(); err == nil && val > 0 {
			return val
		}
		if f, err := n.Float64(); err == nil && f > 0 {
			return int64(f)
		}
	}
	return 0
}

func strField(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	return ""
}

func mapField(m map[string]any, key string) map[string]any {
	if m == nil {
		return nil
	}
	if v, ok := m[key]; ok {
		if sub, ok := v.(map[string]any); ok {
			return sub
		}
	}
	return nil
}

func readJSONLLines(path string, fn func(line []byte)) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	reader := bufio.NewReaderSize(f, 256*1024)
	for {
		line, err := reader.ReadBytes('\n')
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) > 0 && trimmed[0] == '{' {
			fn(trimmed)
		}
		if err != nil {
			if err == io.EOF {
				break
			}
			break
		}
	}
}

func walkFiles(root string, exts []string, fn func(path string, info fs.FileInfo)) {
	if root == "" {
		return
	}
	if _, err := os.Stat(root); err != nil {
		return
	}
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			base := d.Name()
			if base == "node_modules" || base == ".git" || base == "Cache" || base == "Code Cache" {
				return filepath.SkipDir
			}
			return nil
		}
		lower := strings.ToLower(d.Name())
		matched := false
		for _, ext := range exts {
			if strings.HasSuffix(lower, ext) {
				matched = true
				break
			}
		}
		if !matched {
			return nil
		}
		info, ierr := d.Info()
		if ierr != nil || info.Size() == 0 || info.Size() > 256*1024*1024 {
			return nil
		}
		fn(p, info)
		return nil
	})
}

func scanAllTools(home string) []UsageRow {
	agg := NewAggregator()

	// 1. Codex
	codexHome := os.Getenv("CODEX_HOME")
	if codexHome == "" {
		codexHome = filepath.Join(home, ".codex")
	}
	scanCodex(filepath.Join(codexHome, "sessions"), agg)
	scanCodex(filepath.Join(codexHome, "archived_sessions"), agg)

	// 2. Claude Code
	scanClaudeCode(filepath.Join(home, ".claude", "projects"), agg)
	scanClaudeCode(filepath.Join(home, ".config", "claude", "projects"), agg)

	// 3. Gemini CLI & Antigravity
	scanGeminiCLI(filepath.Join(home, ".gemini", "tmp"), agg)
	scanGenericJSONLDir(filepath.Join(home, ".gemini", "antigravity", "brain"), "Antigravity", "Gemini 2.5 Pro", agg)

	// 4. OpenCode
	scanOpenCode(filepath.Join(home, ".local", "share", "opencode", "storage", "message"), agg)
	if appData := os.Getenv("APPDATA"); appData != "" {
		scanOpenCode(filepath.Join(appData, "opencode", "storage", "message"), agg)
	}

	// 5. WorkBuddy / CodeBuddy / OpenClaw / Hermes / Pi / Kimi / Qwen / Grok / Qoder / ZCode / Droid / Kiro
	genericDirs := []struct {
		dir          string
		tool         string
		defaultModel string
	}{
		{filepath.Join(home, ".workbuddy"), "WorkBuddy", "其他模型"},
		{filepath.Join(home, ".codebuddy"), "CodeBuddy", "其他模型"},
		{filepath.Join(home, ".openclaw"), "OpenClaw", "其他模型"},
		{filepath.Join(home, ".hermes"), "Hermes", "其他模型"},
		{filepath.Join(home, ".pi"), "Pi", "其他模型"},
		{filepath.Join(home, ".oh-my-pi"), "Pi", "其他模型"},
		{filepath.Join(home, ".kimi"), "Kimi", "Kimi"},
		{filepath.Join(home, ".qwen"), "Qwen CLI", "Qwen"},
		{filepath.Join(home, ".grok"), "Grok CLI", "Grok"},
		{filepath.Join(home, ".qoder"), "Qoder", "其他模型"},
		{filepath.Join(home, ".zcode"), "ZCode", "其他模型"},
		{filepath.Join(home, ".droid"), "Droid", "其他模型"},
		{filepath.Join(home, ".factory"), "Droid", "其他模型"},
		{filepath.Join(home, ".kiro"), "Kiro", "其他模型"},
	}
	for _, g := range genericDirs {
		scanGenericJSONLDir(g.dir, g.tool, g.defaultModel, agg)
	}

	// 6. IDE Extension Storage (Cline / Roo Code / Kilo Code in VS Code / Cursor / Windsurf / Trae)
	scanIDEExtensions(home, agg)

	return agg.Rows()
}

func scanCodex(dir string, agg *Aggregator) {
	walkFiles(dir, []string{".jsonl"}, func(p string, info fs.FileInfo) {
		currentModel := "GPT-5"
		var prevTotalIn, prevTotalOut, prevTotalCacheRead, prevTotalCacheWrite int64
		hasPrevTotal := false

		readJSONLLines(p, func(line []byte) {
			if !bytes.Contains(line, []byte("token_count")) && !bytes.Contains(line, []byte("turn_context")) {
				return
			}
			var obj map[string]any
			if err := json.Unmarshal(line, &obj); err != nil {
				return
			}
			typ := strField(obj, "type")
			payload := mapField(obj, "payload")
			if payload == nil {
				return
			}
			if typ == "turn_context" {
				if m := strField(payload, "model"); m != "" {
					currentModel = m
				}
				return
			}
			if typ != "event_msg" || strField(payload, "type") != "token_count" {
				return
			}
			infoObj := mapField(payload, "info")
			if infoObj == nil {
				return
			}
			date := parseDateFromTimestamp(obj["timestamp"], info.ModTime())
			if m := strField(infoObj, "model"); m != "" {
				currentModel = m
			}

			if last := mapField(infoObj, "last_token_usage"); last != nil {
				rawIn := toInt64(last["input_tokens"])
				cacheRead := toInt64(last["cached_input_tokens"])
				if cacheRead == 0 {
					cacheRead = toInt64(last["cache_read_input_tokens"])
				}
				cacheWrite := toInt64(last["cache_write_input_tokens"])
				out := toInt64(last["output_tokens"])
				directIn := rawIn - cacheRead
				if directIn < 0 {
					directIn = 0
				}
				agg.Add(date, "Codex", currentModel, directIn, out, cacheRead, cacheWrite)
				if tot := mapField(infoObj, "total_token_usage"); tot != nil {
					prevTotalIn = toInt64(tot["input_tokens"])
					prevTotalOut = toInt64(tot["output_tokens"])
					prevTotalCacheRead = toInt64(tot["cached_input_tokens"])
					prevTotalCacheWrite = toInt64(tot["cache_write_input_tokens"])
					hasPrevTotal = true
				}
				return
			}

			if tot := mapField(infoObj, "total_token_usage"); tot != nil {
				curIn := toInt64(tot["input_tokens"])
				curOut := toInt64(tot["output_tokens"])
				curCR := toInt64(tot["cached_input_tokens"])
				curCW := toInt64(tot["cache_write_input_tokens"])
				dIn, dOut, dCR, dCW := curIn, curOut, curCR, curCW
				if hasPrevTotal {
					dIn = curIn - prevTotalIn
					dOut = curOut - prevTotalOut
					dCR = curCR - prevTotalCacheRead
					dCW = curCW - prevTotalCacheWrite
				}
				prevTotalIn, prevTotalOut, prevTotalCacheRead, prevTotalCacheWrite = curIn, curOut, curCR, curCW
				hasPrevTotal = true
				directIn := dIn - dCR
				if directIn < 0 {
					directIn = 0
				}
				agg.Add(date, "Codex", currentModel, directIn, dOut, dCR, dCW)
			}
		})
	})
}

func scanClaudeCode(dir string, agg *Aggregator) {
	seen := make(map[string]struct{})
	walkFiles(dir, []string{".jsonl"}, func(p string, info fs.FileInfo) {
		readJSONLLines(p, func(line []byte) {
			if !bytes.Contains(line, []byte(`"usage"`)) {
				return
			}
			var obj map[string]any
			if err := json.Unmarshal(line, &obj); err != nil {
				return
			}
			msg := mapField(obj, "message")
			if msg == nil {
				return
			}
			usage := mapField(msg, "usage")
			if usage == nil {
				return
			}
			dedupKey := strField(obj, "requestId")
			if msgID := strField(msg, "id"); msgID != "" {
				dedupKey = msgID + ":" + dedupKey
			}
			if dedupKey != "" && dedupKey != ":" {
				if _, exists := seen[dedupKey]; exists {
					return
				}
				seen[dedupKey] = struct{}{}
			}
			date := parseDateFromTimestamp(obj["timestamp"], info.ModTime())
			model := strField(msg, "model")
			if model == "" {
				model = "Claude Sonnet"
			}
			in := toInt64(usage["input_tokens"])
			out := toInt64(usage["output_tokens"])
			cr := toInt64(usage["cache_read_input_tokens"])
			cw := toInt64(usage["cache_creation_input_tokens"])
			agg.Add(date, "Claude Code", model, in, out, cr, cw)
		})
	})
}

func scanGeminiCLI(dir string, agg *Aggregator) {
	walkFiles(dir, []string{".json"}, func(p string, info fs.FileInfo) {
		if !strings.Contains(filepath.ToSlash(p), "/chats/") {
			return
		}
		raw, err := os.ReadFile(p)
		if err != nil || !bytes.Contains(raw, []byte(`"tokens"`)) {
			return
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			return
		}
		msgs, ok := doc["messages"].([]any)
		if !ok {
			return
		}
		for _, item := range msgs {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			tokens := mapField(m, "tokens")
			if tokens == nil {
				continue
			}
			date := parseDateFromTimestamp(m["timestamp"], info.ModTime())
			model := strField(m, "model")
			if model == "" {
				model = "Gemini 2.5 Pro"
			}
			in := toInt64(tokens["input"])
			out := toInt64(tokens["output"]) + toInt64(tokens["thoughts"])
			cr := toInt64(tokens["cached"])
			directIn := in - cr
			if directIn < 0 {
				directIn = in
			}
			agg.Add(date, "Gemini CLI", model, directIn, out, cr, 0)
		}
	})
}

func scanOpenCode(dir string, agg *Aggregator) {
	walkFiles(dir, []string{".json"}, func(p string, info fs.FileInfo) {
		raw, err := os.ReadFile(p)
		if err != nil || !bytes.Contains(raw, []byte(`"tokens"`)) {
			return
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			return
		}
		tokens := mapField(doc, "tokens")
		if tokens == nil {
			return
		}
		var ts any = doc["time"]
		if timeObj := mapField(doc, "time"); timeObj != nil {
			if c, ok := timeObj["created"]; ok {
				ts = c
			}
		}
		date := parseDateFromTimestamp(ts, info.ModTime())
		model := strField(doc, "modelID", "model")
		if model == "" {
			model = "其他模型"
		}
		in := toInt64(tokens["input"])
		out := toInt64(tokens["output"]) + toInt64(tokens["reasoning"])
		var cr, cw int64
		if cache := mapField(tokens, "cache"); cache != nil {
			cr = toInt64(cache["read"])
			cw = toInt64(cache["write"])
		}
		agg.Add(date, "OpenCode", model, in, out, cr, cw)
	})
}

func extractGenericUsage(obj map[string]any) (in, out, cr, cw int64, model string, ok bool) {
	// Check nested containers commonly used across tools
	candidates := []map[string]any{obj}
	for _, key := range []string{"usage", "tokenUsage", "token_usage", "usageMetadata", "tokens", "metrics"} {
		if sub := mapField(obj, key); sub != nil {
			candidates = append(candidates, sub)
		}
	}
	for _, parentKey := range []string{"message", "span", "payload", "data", "response", "metadata", "attributes"} {
		if parent := mapField(obj, parentKey); parent != nil {
			candidates = append(candidates, parent)
			for _, key := range []string{"usage", "tokenUsage", "token_usage", "usageMetadata", "tokens", "attributes"} {
				if sub := mapField(parent, key); sub != nil {
					candidates = append(candidates, sub)
				}
			}
		}
	}

	model = strField(obj, "model", "modelId", "modelID", "model_name")
	for _, c := range candidates {
		if model == "" {
			model = strField(c, "model", "modelId", "modelID", "model_name", "gen_ai.request.model")
		}
		ci := firstNonZero(c, "input_tokens", "prompt_tokens", "inputTokens", "promptTokenCount", "tokensIn", "input")
		co := firstNonZero(c, "output_tokens", "completion_tokens", "outputTokens", "candidatesTokenCount", "tokensOut", "output")
		ccr := firstNonZero(c, "cache_read_input_tokens", "cached_input_tokens", "cacheReadTokens", "cacheReads", "cachedContentTokenCount", "cache_read")
		ccw := firstNonZero(c, "cache_creation_input_tokens", "cache_write_input_tokens", "cacheWriteTokens", "cacheWrites", "cache_write")
		if ci+co+ccr+ccw > 0 {
			return ci, co, ccr, ccw, model, true
		}
	}
	return 0, 0, 0, 0, model, false
}

func firstNonZero(m map[string]any, keys ...string) int64 {
	for _, k := range keys {
		if v := toInt64(m[k]); v > 0 {
			return v
		}
	}
	return 0
}

func scanGenericJSONLDir(dir, tool, defaultModel string, agg *Aggregator) {
	walkFiles(dir, []string{".jsonl"}, func(p string, info fs.FileInfo) {
		readJSONLLines(p, func(line []byte) {
			if !bytes.Contains(line, []byte("token")) && !bytes.Contains(line, []byte("Token")) && !bytes.Contains(line, []byte("usage")) {
				return
			}
			var obj map[string]any
			if err := json.Unmarshal(line, &obj); err != nil {
				return
			}
			in, out, cr, cw, model, ok := extractGenericUsage(obj)
			if !ok {
				return
			}
			if model == "" {
				model = defaultModel
			}
			ts := obj["timestamp"]
			if ts == nil {
				if span := mapField(obj, "span"); span != nil {
					ts = span["endedAt"]
					if ts == nil {
						ts = span["startedAt"]
					}
				}
			}
			if ts == nil {
				ts = obj["createdAt"]
			}
			date := parseDateFromTimestamp(ts, info.ModTime())
			agg.Add(date, tool, model, in, out, cr, cw)
		})
	})
}

func scanIDEExtensions(home string, agg *Aggregator) {
	var baseDirs []string
	switch runtime.GOOS {
	case "darwin":
		appSup := filepath.Join(home, "Library", "Application Support")
		baseDirs = []string{
			filepath.Join(appSup, "Code", "User", "globalStorage"),
			filepath.Join(appSup, "Cursor", "User", "globalStorage"),
			filepath.Join(appSup, "Windsurf", "User", "globalStorage"),
			filepath.Join(appSup, "Trae", "User", "globalStorage"),
		}
	case "windows":
		if appData := os.Getenv("APPDATA"); appData != "" {
			baseDirs = []string{
				filepath.Join(appData, "Code", "User", "globalStorage"),
				filepath.Join(appData, "Cursor", "User", "globalStorage"),
				filepath.Join(appData, "Windsurf", "User", "globalStorage"),
				filepath.Join(appData, "Trae", "User", "globalStorage"),
			}
		}
	default:
		cfg := filepath.Join(home, ".config")
		baseDirs = []string{
			filepath.Join(cfg, "Code", "User", "globalStorage"),
			filepath.Join(cfg, "Cursor", "User", "globalStorage"),
			filepath.Join(cfg, "Windsurf", "User", "globalStorage"),
			filepath.Join(cfg, "Trae", "User", "globalStorage"),
		}
	}

	extMap := map[string]string{
		"saoudrizwan.claude-dev":        "Cline",
		"rooveterinaryinc.roo-cline":    "Roo Code",
		"kilocode.kilo-code":            "Kilo Code",
	}

	for _, base := range baseDirs {
		for extID, toolName := range extMap {
			tasksDir := filepath.Join(base, extID, "tasks")
			walkFiles(tasksDir, []string{".json"}, func(p string, info fs.FileInfo) {
				if filepath.Base(p) != "ui_messages.json" {
					return
				}
				raw, err := os.ReadFile(p)
				if err != nil || !bytes.Contains(raw, []byte("tokensIn")) {
					return
				}
				var items []map[string]any
				if err := json.Unmarshal(raw, &items); err != nil {
					return
				}
				for _, item := range items {
					if strField(item, "say") != "api_req_started" {
						continue
					}
					text := strField(item, "text")
					if text == "" || text[0] != '{' {
						continue
					}
					var req map[string]any
					if err := json.Unmarshal([]byte(text), &req); err != nil {
						continue
					}
					in := toInt64(req["tokensIn"])
					out := toInt64(req["tokensOut"])
					cr := toInt64(req["cacheReads"])
					cw := toInt64(req["cacheWrites"])
					if in+out+cr+cw == 0 {
						continue
					}
					date := parseDateFromTimestamp(item["ts"], info.ModTime())
					model := strField(req, "model", "apiModelId")
					if model == "" {
						model = "其他模型"
					}
					agg.Add(date, toolName, model, in, out, cr, cw)
				}
			})
		}
	}
}
