export const recordedBatch = `--batch_QLw9FXX2XXKO0wwoBWtbfpZxugBfnGo-
Content-Type: application/http
Content-ID: <response-1RQ4R_gB6onSkCB74JBZ64NjGHXL8i6jz>

HTTP/1.1 200 OK
Date: Sat, 13 Jun 2026 06:01:44 GMT
Cache-Control: private, max-age=0
Expires: Sat, 13 Jun 2026 06:01:44 GMT
Content-Type: application/json; charset=UTF-8
Content-Length: 49

{
  "modifiedTime": "2026-05-11T01:11:07.000Z"
}

--batch_QLw9FXX2XXKO0wwoBWtbfpZxugBfnGo-
Content-Type: application/http
Content-ID: <response-1W5GVWDG5s7IQOgZ1k-yj4AnQzRB6z_oW>

HTTP/1.1 200 OK
Expires: Sat, 13 Jun 2026 06:01:44 GMT
Date: Sat, 13 Jun 2026 06:01:44 GMT
Cache-Control: private, max-age=0
Content-Type: application/json; charset=UTF-8
Content-Length: 49

{
  "modifiedTime": "2020-07-28T17:55:32.000Z"
}

--batch_QLw9FXX2XXKO0wwoBWtbfpZxugBfnGo-
Content-Type: application/http
Content-ID: <response-1bU8hksCsdkS4U_Gc9dkTix8iKMbCdsqN>

HTTP/1.1 200 OK
Expires: Sat, 13 Jun 2026 06:01:44 GMT
Date: Sat, 13 Jun 2026 06:01:44 GMT
Cache-Control: private, max-age=0
Content-Type: application/json; charset=UTF-8
Content-Length: 49

{
  "modifiedTime": "2022-06-29T05:34:49.496Z"
}

--batch_QLw9FXX2XXKO0wwoBWtbfpZxugBfnGo---`;

export const modifiedTime = (date: string) =>
  `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ modifiedTime: date })}`;

export const batchResponse = (entries: Record<string, string>) => {
  const parts = Object.entries(entries).map(
    ([id, response]) => `--batch\r\nContent-Type: application/http\r\nContent-ID: <response-${id}>\r\n\r\n${response}\r\n`
  );
  return new Response(parts.join("") + "--batch--", { headers: { "Content-Type": "multipart/mixed; boundary=batch" } });
};
