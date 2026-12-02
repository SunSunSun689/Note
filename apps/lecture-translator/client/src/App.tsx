import { useEffect, useState, type FormEvent } from 'react'
import { api, setToken } from './api'
import { Link, Route, Routes } from 'react-router-dom'
import Share from './pages/Share'
import Home from './pages/Home'
import Watch from './pages/Watch'
import Settings from './pages/Settings'

export default function App() {
    const [locked, setLocked] = useState(false)
    const [token, setInput] = useState('')
    const [error, setError] = useState('')
    useEffect(() => {
        const lock = () => setLocked(true)
        window.addEventListener('lecture-token-required', lock)
        return () => window.removeEventListener('lecture-token-required', lock)
    }, [])

    const unlock = async (event: FormEvent) => {
        event.preventDefault()
        try {
            await api('/api/jobs', { headers: { Authorization: 'Bearer ' + token.trim() } })
            setToken(token.trim())
            setInput('')
            setError('')
            setLocked(false)
        } catch (err) {
            setError(err instanceof Error ? err.message : '连接失败')
        }
    }

    if (locked) {
        return (
            <main className='content'>
                <form className='settings' onSubmit={unlock}>
                    <label className='form-row'>
                        <span className='form-label'>访问令牌</span>
                        <input
                            className='form-input'
                            type='password'
                            required
                            autoFocus
                            value={token}
                            onChange={(event) => setInput(event.target.value)}
                        />
                    </label>
                    {error && <div className='error-banner'>{error}</div>}
                    <button className='btn-primary'>进入课程同传</button>
                </form>
            </main>
        )
    }
    return (
        <div className='app'>
            <header className='topbar'>
                <Link to='/' className='brand'>
                    NextAI 课程同传
                </Link>
                <Link to='/settings' className='nav-link'>
                    设置
                </Link>
            </header>
            <main className='content'>
                <Routes>
                    <Route path='/' element={<Home />} />
                    <Route path='/share' element={<Share />} />
                    <Route path='/watch/:id' element={<Watch />} />
                    <Route path='/settings' element={<Settings />} />
                </Routes>
            </main>
        </div>
    )
}
