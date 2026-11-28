package notify

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"strings"
	"time"
)

var emailKind = Kind{
	Type:        "email",
	Label:       "邮件",
	Description: "通过 SMTP 发送",
	Icon:        "mail",
	Summary:     "to",
	Fields: []Field{
		{Key: "host", Label: "SMTP 服务器", Type: FieldText, Required: true, Placeholder: "smtp.example.com"},
		{
			Key: "security", Label: "加密方式", Type: FieldSelect, Default: "starttls",
			Options: []Option{
				{Value: "starttls", Label: "STARTTLS (587)"},
				{Value: "tls", Label: "SSL/TLS (465)"},
				{Value: "none", Label: "不加密 (25)"},
			},
		},
		{Key: "port", Label: "端口", Type: FieldNumber, Hint: "留空按加密方式自动选择"},
		{Key: "username", Label: "用户名", Type: FieldText},
		{Key: "password", Label: "密码", Type: FieldSecret},
		{Key: "from", Label: "发件人", Type: FieldText, Required: true, Placeholder: "ACAgent <alert@example.com>"},
		{Key: "to", Label: "收件人", Type: FieldText, Required: true, Hint: "多个用逗号分隔", Full: true},
	},
	send:  sendEmail,
	check: checkEmail,
}

// addresses parses the sender and recipients. The SMTP envelope needs the
// bare addresses: "ACAgent <alert@example.com>" is a valid From header but
// MAIL FROM:<ACAgent <alert@example.com>> is rejected by servers.
func addresses(from, to string) (*mail.Address, []*mail.Address, error) {
	sender, err := mail.ParseAddress(from)
	if err != nil {
		return nil, nil, fmt.Errorf("发件人地址无效：%s", from)
	}
	rcpts, err := mail.ParseAddressList(recipientSeparators.Replace(to))
	if err != nil || len(rcpts) == 0 {
		return nil, nil, fmt.Errorf("收件人地址无效：%s", to)
	}
	return sender, rcpts, nil
}

var recipientSeparators = strings.NewReplacer("；", ",", ";", ",", "，", ",")

func checkEmail(cfg map[string]string) error {
	_, _, err := addresses(cfg["from"], cfg["to"])
	return err
}

// sendEmail delivers a plain-text message; security is starttls (default),
// tls or none.
func sendEmail(ctx context.Context, cfg map[string]string, title, body string) error {
	host, port := cfg["host"], cfg["port"]
	if host == "" {
		return errors.New("host is required")
	}
	from, to, err := addresses(cfg["from"], cfg["to"])
	if err != nil {
		return err
	}
	security := cfg["security"]
	if security == "" {
		security = "starttls"
	}
	if port == "" {
		port = map[string]string{"tls": "465", "starttls": "587", "none": "25"}[security]
	}

	client, err := dialSMTP(ctx, net.JoinHostPort(host, port), host, security)
	if err != nil {
		return err
	}
	defer client.Close()

	if user := cfg["username"]; user != "" {
		if err := client.Auth(smtp.PlainAuth("", user, cfg["password"], host)); err != nil {
			return fmt.Errorf("smtp auth: %w", err)
		}
	}
	if err := client.Mail(from.Address); err != nil {
		return err
	}
	for _, rcpt := range to {
		if err := client.Rcpt(rcpt.Address); err != nil {
			return err
		}
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(buildMessage(from, to, title, body)); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return client.Quit()
}

func dialSMTP(ctx context.Context, addr, host, security string) (*smtp.Client, error) {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	tlsConfig := &tls.Config{ServerName: host}

	var conn net.Conn
	var err error
	if security == "tls" {
		conn, err = (&tls.Dialer{NetDialer: dialer, Config: tlsConfig}).DialContext(ctx, "tcp", addr)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		return nil, err
	}
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}

	client, err := smtp.NewClient(conn, host)
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	if security == "starttls" {
		if err := client.StartTLS(tlsConfig); err != nil {
			_ = client.Close()
			return nil, fmt.Errorf("starttls: %w", err)
		}
	}
	return client, nil
}

func buildMessage(from *mail.Address, to []*mail.Address, title, body string) []byte {
	rcpts := make([]string, len(to))
	for i, a := range to {
		rcpts[i] = a.String()
	}
	var b strings.Builder
	b.WriteString("From: " + from.String() + "\r\n")
	b.WriteString("To: " + strings.Join(rcpts, ", ") + "\r\n")
	b.WriteString("Subject: " + mime.QEncoding.Encode("utf-8", title) + "\r\n")
	b.WriteString("Date: " + time.Now().Format(time.RFC1123Z) + "\r\n")
	b.WriteString("MIME-Version: 1.0\r\n")
	b.WriteString("Content-Type: text/plain; charset=utf-8\r\n")
	b.WriteString("Content-Transfer-Encoding: 8bit\r\n\r\n")
	b.WriteString(strings.ReplaceAll(body, "\n", "\r\n"))
	b.WriteString("\r\n")
	return []byte(b.String())
}
