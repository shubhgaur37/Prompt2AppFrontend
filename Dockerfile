# The local startup script builds dist/ using Vite. Nginx only serves the compiled files.
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist/ /usr/share/nginx/html/
EXPOSE 80
