import type { Configuration as DevServerConfiguration, } from 'webpack-dev-server'
import { type BuildOptions, } from './types/config'

export function buildDevServer (options: BuildOptions): DevServerConfiguration {
    return {
        port: options.port,
        open: false,
        historyApiFallback: true,
        hot: true,
        allowedHosts: ['all'],
        proxy: options.apiProxyTarget
            ? [{
                context: ['/api'],
                target: options.apiProxyTarget,
                changeOrigin: true,
            }]
            : undefined,
    }
}
