const http = require('http')
const port = process.env.PORT || 1337
const server = http.createServer(function(req, res)) {
    res.end(JSON.stringify({text:'hi'}))
}

server.listen(port)
console.log('Server Listening on Port ${port}')