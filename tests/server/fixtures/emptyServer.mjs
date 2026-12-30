// Answers 200 with an empty body to everything: a suite that passes against it checks nothing.
import http from 'node:http';

http.createServer((_req, res) => res.end()).listen(Number(process.env.PORT), process.env.HOST);
