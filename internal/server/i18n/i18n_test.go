package i18n

import (
	"fmt"
	"testing"
)

func TestT(t *testing.T) {
	cases := []struct{ in, want string }{
		{"用户名或密码错误", "Incorrect username or password"},
		{fmt.Sprintf("尝试次数过多，请 %d 秒后再试", 30), "Too many attempts, try again in 30 seconds"},
		{fmt.Sprintf("主机 %s CPU 使用率 %.1f%% 超过 %.0f%%", "web-1", 93.25, 90.0), "Host web-1 CPU usage 93.2% is above 90%"},
		{fmt.Sprintf("主机 %s 的文件监控 %s（%s）超限：%s", "web-1", "日志", "/var/log", fmt.Sprintf("总大小 %s 超过 %s", "3 GB", "2 GB")),
			"File watch 日志 (/var/log) on host web-1 is over limit: Total size 3 GB is over 2 GB"},
		{fmt.Sprintf("主机 %s 的进程 %s：%s，当前峰值 %.0f%s", "web-1", "java（用户 app）", "CPU 占用过高", 180.0, "%（单核满载为 100%）"),
			"Process java (user app) on host web-1: High CPU usage, current peak 180% (100% is one full core)"},
		{fmt.Sprintf("%s\n时间：%s", fmt.Sprintf("主机 %s 离线", "db"), "2026-01-02 03:04:05"), "Host db is offline\nTime: 2026-01-02 03:04:05"},
		{"[告警] 生产机离线", "[Alert] 生产机离线"},
		{"请填写SMTP 服务器", "SMTP server is required"},
		{"自定义的消息", "自定义的消息"},
	}
	for _, c := range cases {
		if got := T(EN, c.in); got != c.want {
			t.Errorf("T(%q) = %q, want %q", c.in, got, c.want)
		}
	}
	if got := T(ZH, "用户名或密码错误"); got != "用户名或密码错误" {
		t.Errorf("zh-CN changed the message: %q", got)
	}
}
