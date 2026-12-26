import path from "path"
import { type Configuration } from "webpack"
import { config, } from 'dotenv'
import { buildWebpackConfig, } from './config/build/buildWebpackConfig'
import { type BuildEnv, type BuildPaths, } from './config/build/types/config'

export default (env: BuildEnv): Configuration => {
	const paths: BuildPaths = {
        entry: path.resolve(__dirname, 'src', 'index.tsx'),
        build: path.resolve(__dirname, 'build'),
        html: path.resolve(__dirname, 'public', 'index.html'),
        favicon: path.resolve(__dirname, 'public', 'favicon.svg'),
        src: path.resolve(__dirname, 'src'),
        locales: path.resolve(__dirname, 'public', 'locales'),
        buildLocales: path.resolve(__dirname, 'build', 'locales'),
    }

	const mode = env.mode || "development"
	const PORT = env.port || 3000
	const isDev = mode === "development"
    const envConfig = config().parsed ?? {}
    const strapiURL = env?.strapiURL ?? envConfig.strapiURL ?? ''
    const ymapKey = env?.ymapKey ?? envConfig.ymapKey ?? ''
    const emailJSServiceId = env?.emailJSServiceId ?? envConfig.emailJSServiceId ?? ''
    const emailJSRequestTemplateId = env?.emailJSRequestTemplateId ?? envConfig.emailJSRequestTemplateId ?? ''
    const emailJSVacancyTemplateId = env?.emailJSVacancyTemplateId ?? envConfig.emailJSVacancyTemplateId ?? ''
    const emailJSPublicKey = env?.emailJSPublicKey ?? envConfig.emailJSPublicKey ?? ''
    const apiUrl = String(env?.apiUrl ?? envConfig.apiUrl ?? '/api').trim().replace(/\/+$/, '') || '/api'
    const apiProxyTarget = env?.apiProxyTarget ?? (
        process.env.DEV_API_PROXY_TARGET?.trim()
        || envConfig.DEV_API_PROXY_TARGET
        || 'http://localhost:3001'
    )

	return buildWebpackConfig({
        mode,
        paths,
        isDev,
        strapiURL,
        ymapKey,
        emailJSServiceId,
        emailJSRequestTemplateId,
        emailJSVacancyTemplateId,
        emailJSPublicKey,
        apiProxyTarget,
        apiUrl,
        port: PORT,
        project: 'main',
    })
}
