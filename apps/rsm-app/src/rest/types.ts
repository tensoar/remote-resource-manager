
export type HTTPMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'OPTION';

export type ApiInfo = {
    path: string,
    method: HTTPMethod,
    unauthed?: boolean
}
