# Preprod transaction evidence

Tệp này được tạo tự động bởi integration test. Không điền hash giả hoặc hash
từ giao dịch không thuộc dự án.

| Giao dịch | TxHash | Fee (lovelace) | ExUnits (mem/cpu) | Ghi chú |
| --- | --- | ---: | ---: | --- |
| initializeRegistry | c148bc711860c7d11471d0391a6639a1e3544010c162ec2b5692a515b5377184 | 333910 | 157615/52701122 | Seed one-shot |
| subscribe | 46dda0458885b21bca8bd2e964fed8a7767327347abf01b91902afb7544cde2b | 413567 | 878730/311295571 | Đúng 10 ADA kỳ 1 |
| topUp | 739761893f7fc30f3118a4c1043494f9b67fc79ffd5ffccc82ca40529f16763e | 304589 | 295274/102162069 | Không đổi datum |
| cancel | ffd851f68e1dec1f32b087d59d63ca5c9bde5495578d646ee0ab112ab7e7943f | 310413 | 383505/118439141 | Burn cặp 100/222 |
| chargeOnTime | cf97ca7a6d5a9d12bb26464777a8c5804bd2df8ec72f5e1b92af925a4b86ab0c | 324728 | 456320/177542418 | Có ít nhất một lần chạm tier giảm giá |
| collectSingle | 98042f01ecedb67fe58272563d51cf339b2612e25987307122d2a89f406db4f0 | 322770 | 436801/166004585 | Subscribe rồi collect đúng 1 vault |
| chargeLate | 9a70e686baad49cb20083eede002c115b44f61f5525630168c5402dbe8353aa3 | 322770 | 436801/166004585 | Chỉ thu 1 kỳ |
| batchCollect | 9275095ddd1e891947d1dc778451c2eb1c640d166b26f66360e821bfcff50c4f | 401052 | 1096517/424764577 | Chính xác 3 vault |

Cập nhật lần cuối: 2026-12-15T06:34:24.509Z
